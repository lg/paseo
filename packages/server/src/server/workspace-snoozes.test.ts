import os from "node:os";
import path from "node:path";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import type { ChangeRequestRouter } from "../services/change-request-router.js";
import type {
  ChangeRequestSnapshot,
  ChangeRequestSource,
} from "../services/change-request-source.js";
import { createTestLogger } from "../test-utils/test-logger.js";
import {
  createPersistedWorkspaceRecord,
  FileBackedWorkspaceRegistry,
  type WorkspaceChangeRequestSnooze,
  type WorkspaceSnooze,
} from "./workspace-registry.js";
import {
  buildInitialChangeRequestSnoozeBaseline,
  evaluateChangeRequestSnoozeUpdate,
  WorkspaceSnoozes,
} from "./workspace-snoozes.js";

const BEFORE_WAKE = new Date("2026-11-07T17:59:00.000Z");
const WAKE = "2026-11-07T18:00:00.000Z";
const AFTER_WAKE = new Date("2026-11-07T18:00:30.000Z");

describe("WorkspaceSnoozes", () => {
  let tmpDir: string;
  let registry: FileBackedWorkspaceRegistry;
  let now: Date;
  let leftDone: Set<string>;
  let notified: Array<{ workspaceId: string; reason: string | null }>;
  let onActivity: (() => void) | null;
  let snoozes: WorkspaceSnoozes;
  let changeRequestObservers: Map<
    string,
    {
      callbacks: Parameters<ChangeRequestSource["observe"]>[1];
      released: boolean;
    }
  >;
  let router: ChangeRequestRouter;

  beforeEach(async () => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "workspace-snoozes-"));
    registry = new FileBackedWorkspaceRegistry(path.join(tmpDir, "workspaces.json"), logger());
    await registry.initialize();
    now = BEFORE_WAKE;
    leftDone = new Set();
    notified = [];
    onActivity = null;
    changeRequestObservers = new Map();
    const fakeSource: ChangeRequestSource = {
      resolve: (url) => url,
      describe: (url) => url,
      observe(url, callbacks) {
        const entry = { callbacks, released: false };
        changeRequestObservers.set(url, entry);
        return () => {
          entry.released = true;
          if (changeRequestObservers.get(url) === entry) {
            changeRequestObservers.delete(url);
          }
        };
      },
    };
    router = {
      resolve: async (url) => ({ forge: "github", url }),
      source: (forge) => (forge === "github" ? fakeSource : null),
    };
    snoozes = createSnoozes(registry);
  });

  afterEach(() => {
    snoozes.stop();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function logger() {
    return createTestLogger();
  }

  function createSnoozes(
    target: FileBackedWorkspaceRegistry,
    overrides?: {
      logger?: ReturnType<typeof createTestLogger>;
      hasLeftDone?: (workspaceId: string) => Promise<boolean>;
    },
  ): WorkspaceSnoozes {
    return new WorkspaceSnoozes({
      registry: target,
      hasLeftDone: overrides?.hasLeftDone ?? (async (workspaceId) => leftDone.has(workspaceId)),
      subscribeToActivity: (callback) => {
        onActivity = callback;
        return () => {
          onActivity = null;
        };
      },
      notify: (workspace, reason) =>
        notified.push({ workspaceId: workspace.workspaceId, reason: reason ?? null }),
      changeRequestRouter: router,
      logger: overrides?.logger ?? logger(),
      now: () => now,
    });
  }

  async function addWorkspace(
    workspaceId: string,
    snooze: WorkspaceSnooze | null,
    archivedAt: string | null = null,
    changeRequestSnooze: WorkspaceChangeRequestSnooze | null = null,
  ) {
    await registry.upsert(
      createPersistedWorkspaceRecord({
        workspaceId,
        projectId: "project",
        cwd: `/tmp/${workspaceId}`,
        kind: "local_checkout",
        displayName: workspaceId,
        createdAt: "2026-11-07T10:00:00.000Z",
        updatedAt: "2026-11-07T10:00:00.000Z",
        archivedAt,
        snooze,
        changeRequestSnooze,
      }),
    );
  }

  async function snoozeOf(workspaceId: string) {
    return (await registry.get(workspaceId))?.snooze ?? null;
  }

  async function changeRequestSnoozeOf(workspaceId: string) {
    return (await registry.get(workspaceId))?.changeRequestSnooze ?? null;
  }

  test("leaves a snooze alone until its time", async () => {
    await addWorkspace("ws", { until: WAKE, notifiedAt: null });

    await snoozes.check();

    expect(notified).toEqual([]);
    expect(await snoozeOf("ws")).toEqual({ until: WAKE, notifiedAt: null });
  });

  test("notifies once when the time passes, flags attention, and keeps the wake time", async () => {
    await addWorkspace("ws", { until: WAKE, notifiedAt: null });
    now = AFTER_WAKE;

    await snoozes.check();
    await snoozes.check();

    expect(notified).toEqual([{ workspaceId: "ws", reason: null }]);
    expect(await snoozeOf("ws")).toEqual({
      until: WAKE,
      notifiedAt: AFTER_WAKE.toISOString(),
      requiresAttention: true,
    });
  });

  test("does not notify again after a restart", async () => {
    await addWorkspace("ws", { until: WAKE, notifiedAt: null });
    now = AFTER_WAKE;
    await snoozes.check();

    const reloaded = new FileBackedWorkspaceRegistry(
      path.join(tmpDir, "workspaces.json"),
      logger(),
    );
    await reloaded.initialize();
    await createSnoozes(reloaded).check();

    expect(notified).toEqual([{ workspaceId: "ws", reason: null }]);
  });

  test("drops a pending snooze when the workspace leaves Done", async () => {
    await addWorkspace("ws", { until: WAKE, notifiedAt: null });
    snoozes.start();
    await snoozes.check();

    leftDone.add("ws");
    onActivity?.();
    await snoozes.check();

    expect(await snoozeOf("ws")).toBeNull();
    now = AFTER_WAKE;
    await snoozes.check();
    expect(notified).toEqual([]);
  });

  test("watches activity only while a snooze is pending", async () => {
    snoozes.start();
    await snoozes.check();
    expect(onActivity).toBeNull();

    await addWorkspace("ws", { until: WAKE, notifiedAt: null });
    await snoozes.check();
    expect(onActivity).not.toBeNull();

    now = AFTER_WAKE;
    await snoozes.check();
    expect(onActivity).toBeNull();
  });

  test("keeps a woken snooze when the workspace works again", async () => {
    await addWorkspace("ws", { until: WAKE, notifiedAt: AFTER_WAKE.toISOString() });
    leftDone.add("ws");

    await snoozes.check();

    expect(await snoozeOf("ws")).toEqual({ until: WAKE, notifiedAt: AFTER_WAKE.toISOString() });
  });

  test("never notifies for an archived workspace", async () => {
    await addWorkspace("ws", { until: WAKE, notifiedAt: null }, "2026-11-07T12:00:00.000Z");
    now = AFTER_WAKE;

    await snoozes.check();

    expect(notified).toEqual([]);
  });

  test("archiving drops a pending snooze and pending change-request snooze", async () => {
    await addWorkspace("ws", { until: WAKE, notifiedAt: null });
    await addWorkspace("ws-pr", null, null, makePrSnooze());
    snoozes.start();
    await snoozes.check();
    const obs = changeRequestObservers.get(PR_URL);
    expect(obs).toBeDefined();

    await registry.archive("ws", "2026-11-07T12:00:00.000Z");
    await registry.archive("ws-pr", "2026-11-07T12:00:00.000Z");
    await snoozes.check();

    expect(await snoozeOf("ws")).toBeNull();
    expect(await changeRequestSnoozeOf("ws-pr")).toBeNull();
    expect(obs!.released).toBe(true);
  });

  const PR_URL = "https://github.com/acme/repo/pull/5149";

  function makePrSnooze(
    overrides: Partial<WorkspaceChangeRequestSnooze> = {},
  ): WorkspaceChangeRequestSnooze {
    return {
      forge: "github",
      url: PR_URL,
      baseline: null,
      seenActivity: null,
      createdAt: BEFORE_WAKE.toISOString(),
      wokeAt: null,
      wakeReason: null,
      requiresAttention: false,
      notifiedAt: null,
      ...overrides,
    };
  }

  function makeSnapshot(overrides: Partial<ChangeRequestSnapshot> = {}): ChangeRequestSnapshot {
    return {
      state: "open",
      headSha: "sha-1",
      checksState: "pending",
      checks: [{ id: "chk-1", name: "ci", state: "pending" }],
      reviewDecision: null,
      activity: [],
      ...overrides,
    };
  }

  test("PR snooze captures baseline, ignores pending->passed, and wakes on merge into attention", async () => {
    await addWorkspace("ws-pr", null, null, makePrSnooze());
    await snoozes.check();
    const obs = changeRequestObservers.get(PR_URL);
    expect(obs).toBeDefined();

    // First snapshot records baseline and existing comment without waking.
    await obs!.callbacks.snapshot(
      makeSnapshot({
        activity: [{ id: "old-comment", kind: "comment", url: `${PR_URL}#c1` }],
      }),
    );
    let stored = await changeRequestSnoozeOf("ws-pr");
    expect(stored?.wokeAt).toBeNull();
    expect(stored?.seenActivity).toEqual(["old-comment"]);
    expect(notified).toEqual([]);

    // Checks finishing green does NOT wake an external PR snooze.
    await obs!.callbacks.snapshot(
      makeSnapshot({
        checksState: "passed",
        checks: [{ id: "chk-1", name: "ci", state: "passed" }],
        activity: [{ id: "old-comment", kind: "comment", url: `${PR_URL}#c1` }],
      }),
    );
    stored = await changeRequestSnoozeOf("ws-pr");
    expect(stored?.wokeAt).toBeNull();
    expect(notified).toEqual([]);

    // Merging wakes it with attention and releases the observer.
    now = AFTER_WAKE;
    await obs!.callbacks.snapshot(
      makeSnapshot({
        state: "merged",
        checksState: "passed",
        checks: [{ id: "chk-1", name: "ci", state: "passed" }],
      }),
    );

    stored = await changeRequestSnoozeOf("ws-pr");
    expect(stored).toMatchObject({
      wokeAt: AFTER_WAKE.toISOString(),
      wakeReason: "PR merged",
      requiresAttention: true,
      notifiedAt: AFTER_WAKE.toISOString(),
    });
    expect(notified).toEqual([{ workspaceId: "ws-pr", reason: "PR merged" }]);
    expect(obs!.released).toBe(true);
  });

  test("PR snooze wakes on actionable changes and ignores bots, self comments, and passing CI", () => {
    const baseline = {
      state: "open" as const,
      headSha: "sha-1",
      checksState: "pending" as const,
      checks: [{ id: "chk-1", name: "ci", state: "pending" as const }],
      reviewDecision: null,
    };

    expect(
      evaluateChangeRequestSnoozeUpdate(
        baseline,
        ["c-old"],
        makeSnapshot({
          checksState: "passed",
          checks: [{ id: "chk-1", name: "ci", state: "passed" }],
          activity: [{ id: "c-old", kind: "comment", url: `${PR_URL}#c1` }],
        }),
      ),
    ).toMatchObject({ wake: false, reason: null });

    expect(
      evaluateChangeRequestSnoozeUpdate(
        baseline,
        ["c-old"],
        makeSnapshot({
          checksState: "failed",
          checks: [{ id: "chk-1", name: "ci", state: "failed" }],
        }),
      ),
    ).toMatchObject({ wake: true, reason: "Checks failed" });

    // A new head SHA with a failing check wakes even if the check ID matched an earlier failed check.
    expect(
      evaluateChangeRequestSnoozeUpdate(
        {
          ...baseline,
          checksState: "failed",
          checks: [{ id: "chk-1", name: "ci", state: "failed" }],
        },
        ["c-old"],
        makeSnapshot({
          headSha: "sha-2",
          checksState: "failed",
          checks: [{ id: "chk-1", name: "ci", state: "failed" }],
        }),
      ),
    ).toMatchObject({ wake: true, reason: "Checks failed" });

    expect(
      evaluateChangeRequestSnoozeUpdate(
        baseline,
        ["c-old"],
        makeSnapshot({
          reviewDecision: "CHANGES_REQUESTED",
        }),
      ),
    ).toMatchObject({ wake: true, reason: "Changes requested" });

    // Bot and self-authored comments do NOT wake, and are added to seenActivity.
    const ignored = evaluateChangeRequestSnoozeUpdate(
      baseline,
      ["c-old"],
      makeSnapshot({
        activity: [
          { id: "c-old", kind: "comment", url: `${PR_URL}#c1` },
          { id: "c-bot", kind: "comment", url: `${PR_URL}#c2`, isBot: true },
          { id: "c-self", kind: "comment", url: `${PR_URL}#c3`, isViewer: true },
        ],
      }),
    );
    expect(ignored).toMatchObject({
      wake: false,
      reason: null,
      seenActivity: ["c-old", "c-bot", "c-self"],
    });

    // A human reviewer comment wakes.
    expect(
      evaluateChangeRequestSnoozeUpdate(
        baseline,
        ["c-old", "c-bot", "c-self"],
        makeSnapshot({
          activity: [
            { id: "c-old", kind: "comment", url: `${PR_URL}#c1` },
            { id: "c-human", kind: "comment", url: `${PR_URL}#c4` },
          ],
        }),
      ),
    ).toMatchObject({ wake: true, reason: "New comment" });

    expect(
      evaluateChangeRequestSnoozeUpdate(
        baseline,
        ["c-old"],
        makeSnapshot({
          activity: [{ id: "rev-1", kind: "review", url: `${PR_URL}#r1` }],
        }),
      ),
    ).toMatchObject({ wake: true, reason: "New review" });

    expect(
      evaluateChangeRequestSnoozeUpdate(
        baseline,
        ["c-old"],
        makeSnapshot({
          state: "closed",
        }),
      ),
    ).toMatchObject({ wake: true, reason: "PR closed" });

    // GitLab approval resets do not wake, unapprovals wake with "Approval removed", and bot approvals are ignored.
    expect(
      evaluateChangeRequestSnoozeUpdate(
        baseline,
        ["c-old"],
        makeSnapshot({
          activity: [
            {
              id: "approval-note:1",
              kind: "approval",
              approvalAction: "reset",
              url: `${PR_URL}#n1`,
            },
            {
              id: "approval-note:2",
              kind: "approval",
              approvalAction: "approved",
              isBot: true,
              url: `${PR_URL}#n2`,
            },
          ],
        }),
      ),
    ).toMatchObject({
      wake: false,
      reason: null,
      seenActivity: ["c-old", "approval-note:1", "approval-note:2"],
    });

    expect(
      evaluateChangeRequestSnoozeUpdate(
        baseline,
        ["c-old"],
        makeSnapshot({
          activity: [
            {
              id: "approval-note:3",
              kind: "approval",
              approvalAction: "unapproved",
              url: `${PR_URL}#n3`,
            },
          ],
        }),
      ),
    ).toMatchObject({ wake: true, reason: "Approval removed" });
  });

  test("wakes on first poll when human feedback arrives between snooze creation and first poll", async () => {
    await addWorkspace("ws-pr", null, null, makePrSnooze());
    await snoozes.check();
    const obs = changeRequestObservers.get(PR_URL);
    expect(obs).toBeDefined();

    now = AFTER_WAKE;
    await obs!.callbacks.snapshot(
      makeSnapshot({
        activity: [
          {
            id: "c-before",
            kind: "comment",
            url: `${PR_URL}#c1`,
            createdAt: "2026-11-07T17:00:00.000Z",
          },
          {
            id: "c-after-bot",
            kind: "comment",
            url: `${PR_URL}#c2`,
            createdAt: "2026-11-07T17:59:30.000Z",
            isBot: true,
          },
          {
            id: "c-after-human",
            kind: "comment",
            url: `${PR_URL}#c3`,
            createdAt: "2026-11-07T17:59:45.000Z",
          },
        ],
      }),
    );

    const stored = await changeRequestSnoozeOf("ws-pr");
    expect(stored).toMatchObject({
      wokeAt: AFTER_WAKE.toISOString(),
      wakeReason: "New comment",
      requiresAttention: true,
      notifiedAt: AFTER_WAKE.toISOString(),
    });
    expect(notified).toEqual([{ workspaceId: "ws-pr", reason: "New comment" }]);
  });

  test("seeded runtime baseline catches check failures before first poll without waking on historical comments or already-failed checks", () => {
    const seeded = buildInitialChangeRequestSnoozeBaseline({
      pullRequest: {
        url: PR_URL,
        title: "External PR",
        state: "open",
        baseRefName: "main",
        headRefName: "feat",
        headSha: "sha-1",
        isMerged: false,
        checksStatus: "pending",
        checks: [
          { name: "lint", status: "failure", url: null },
          { name: "test", status: "pending", url: null },
        ],
        reviewDecision: null,
      },
      resolvedUrl: PR_URL,
    });
    expect(seeded).not.toBeNull();

    // Already-failed check + historical comment on first poll (seenActivity === null) does not wake.
    const firstPoll = evaluateChangeRequestSnoozeUpdate(
      seeded,
      null,
      makeSnapshot({
        headSha: "sha-1",
        checksState: "failed",
        checks: [
          { id: "CR_lint", name: "lint", state: "failed" },
          { id: "CR_test", name: "test", state: "passed" },
        ],
        activity: [{ id: "c-old", kind: "comment", url: `${PR_URL}#c1` }],
      }),
    );
    expect(firstPoll).toMatchObject({ wake: false, reason: null, seenActivity: ["c-old"] });

    // A previously pending check failing before the first poll DOES wake immediately.
    const newlyFailed = evaluateChangeRequestSnoozeUpdate(
      seeded,
      null,
      makeSnapshot({
        headSha: "sha-1",
        checksState: "failed",
        checks: [
          { id: "CR_lint", name: "lint", state: "failed" },
          { id: "CR_test", name: "test", state: "failed" },
        ],
        activity: [{ id: "c-old", kind: "comment", url: `${PR_URL}#c1` }],
      }),
    );
    expect(newlyFailed).toMatchObject({ wake: true, reason: "Checks failed" });
  });

  test("PR snooze survives restart, keeps timed snooze field null for downgrade safety, and wakes if merged while down", async () => {
    await addWorkspace(
      "ws-pr",
      null,
      null,
      makePrSnooze({
        baseline: {
          state: "open",
          headSha: "sha-1",
          checksState: "passed",
          checks: [],
          reviewDecision: null,
        },
        seenActivity: ["c1"],
      }),
    );

    // Verify an older daemon that only knows timed `snooze` can still parse workspaces.json.
    const raw = JSON.parse(readFileSync(path.join(tmpDir, "workspaces.json"), "utf8")) as unknown[];
    const legacyRecordSchema = z.object({
      workspaceId: z.string(),
      snooze: z.object({ until: z.string(), notifiedAt: z.string().nullable() }).nullable(),
    });
    expect(z.array(legacyRecordSchema).parse(raw)).toEqual([
      { workspaceId: "ws-pr", snooze: null },
    ]);

    const reloaded = new FileBackedWorkspaceRegistry(
      path.join(tmpDir, "workspaces.json"),
      logger(),
    );
    await reloaded.initialize();
    const restarted = createSnoozes(reloaded);
    now = AFTER_WAKE;
    await restarted.check();

    const obs = changeRequestObservers.get(PR_URL);
    expect(obs).toBeDefined();
    await obs!.callbacks.snapshot(makeSnapshot({ state: "merged" }));

    expect(notified).toEqual([{ workspaceId: "ws-pr", reason: "PR merged" }]);
    const stored = (await reloaded.get("ws-pr"))?.changeRequestSnooze;
    expect(stored?.requiresAttention).toBe(true);
    restarted.stop();
  });

  test("drops pending PR snooze and releases observer when workspace leaves Done", async () => {
    await addWorkspace("ws-pr", null, null, makePrSnooze());
    snoozes.start();
    await snoozes.check();
    const obs = changeRequestObservers.get(PR_URL);
    expect(obs).toBeDefined();

    leftDone.add("ws-pr");
    onActivity?.();
    await snoozes.check();

    expect(await changeRequestSnoozeOf("ws-pr")).toBeNull();
    expect(obs!.released).toBe(true);
  });

  test("stop prevents an in-flight check from registering a new PR observer", async () => {
    await addWorkspace("ws-pr", null, null, makePrSnooze());
    let releaseHasLeftDone!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseHasLeftDone = resolve;
    });
    const gatedSnoozes = createSnoozes(registry, {
      hasLeftDone: async () => {
        await gate;
        return false;
      },
    });
    const inFlight = gatedSnoozes.check();
    gatedSnoozes.stop();
    releaseHasLeftDone();
    await inFlight;

    expect(changeRequestObservers.size).toBe(0);
  });

  test("stop while an in-flight snapshot callback awaits prevents wake writes and notifications", async () => {
    await addWorkspace("ws-pr", null, null, makePrSnooze());
    let blockSnapshot = false;
    let releaseSnapshotHasLeftDone!: () => void;
    const snapshotGate = new Promise<void>((resolve) => {
      releaseSnapshotHasLeftDone = resolve;
    });
    const gatedSnoozes = createSnoozes(registry, {
      hasLeftDone: async () => {
        if (blockSnapshot) {
          await snapshotGate;
        }
        return false;
      },
    });
    await gatedSnoozes.check();
    const obs = changeRequestObservers.get(PR_URL);
    expect(obs).toBeDefined();

    blockSnapshot = true;
    now = AFTER_WAKE;
    const snapshotPromise = obs!.callbacks.snapshot(makeSnapshot({ state: "merged" }));
    await Promise.resolve();
    await Promise.resolve();
    gatedSnoozes.stop();
    releaseSnapshotHasLeftDone();
    await snapshotPromise;

    const stored = await changeRequestSnoozeOf("ws-pr");
    expect(stored?.wokeAt).toBeNull();
    expect(notified).toEqual([]);
  });

  test("logs missing forge source warning once across repeated checks", async () => {
    const testLogger = createTestLogger();
    const warnSpy = vi.spyOn(testLogger, "warn");
    const localSnoozes = createSnoozes(registry, { logger: testLogger });
    await addWorkspace(
      "ws-gitlab",
      null,
      null,
      makePrSnooze({ forge: "gitlab", url: "https://gitlab.com/acme/repo/-/merge_requests/1" }),
    );

    await localSnoozes.check();
    await localSnoozes.check();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    localSnoozes.stop();
  });
});

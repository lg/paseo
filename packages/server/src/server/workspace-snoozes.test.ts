import os from "node:os";
import path from "node:path";
import { mkdtempSync, rmSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { createTestLogger } from "../test-utils/test-logger.js";
import {
  createPersistedWorkspaceRecord,
  FileBackedWorkspaceRegistry,
  type WorkspaceSnooze,
} from "./workspace-registry.js";
import { WorkspaceSnoozes } from "./workspace-snoozes.js";

const BEFORE_WAKE = new Date("2026-11-07T17:59:00.000Z");
const WAKE = "2026-11-07T18:00:00.000Z";
const AFTER_WAKE = new Date("2026-11-07T18:00:30.000Z");

describe("WorkspaceSnoozes", () => {
  let tmpDir: string;
  let registry: FileBackedWorkspaceRegistry;
  let now: Date;
  let leftDone: Set<string>;
  let notified: string[];
  let onActivity: (() => void) | null;
  let snoozes: WorkspaceSnoozes;

  beforeEach(async () => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "workspace-snoozes-"));
    registry = new FileBackedWorkspaceRegistry(path.join(tmpDir, "workspaces.json"), logger());
    await registry.initialize();
    now = BEFORE_WAKE;
    leftDone = new Set();
    notified = [];
    onActivity = null;
    snoozes = createSnoozes(registry);
  });

  afterEach(() => {
    snoozes.stop();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function logger() {
    return createTestLogger();
  }

  function createSnoozes(target: FileBackedWorkspaceRegistry): WorkspaceSnoozes {
    return new WorkspaceSnoozes({
      registry: target,
      hasLeftDone: async (workspaceId) => leftDone.has(workspaceId),
      subscribeToActivity: (callback) => {
        onActivity = callback;
        return () => {
          onActivity = null;
        };
      },
      notify: (workspace) => notified.push(workspace.workspaceId),
      logger: logger(),
      now: () => now,
    });
  }

  async function addWorkspace(
    workspaceId: string,
    snooze: WorkspaceSnooze | null,
    archivedAt: string | null = null,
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
      }),
    );
  }

  async function snoozeOf(workspaceId: string) {
    return (await registry.get(workspaceId))?.snooze ?? null;
  }

  test("leaves a snooze alone until its time", async () => {
    await addWorkspace("ws", { until: WAKE, notifiedAt: null });

    await snoozes.check();

    expect(notified).toEqual([]);
    expect(await snoozeOf("ws")).toEqual({ until: WAKE, notifiedAt: null });
  });

  test("notifies once when the time passes and keeps the wake time", async () => {
    await addWorkspace("ws", { until: WAKE, notifiedAt: null });
    now = AFTER_WAKE;

    await snoozes.check();
    await snoozes.check();

    expect(notified).toEqual(["ws"]);
    expect(await snoozeOf("ws")).toEqual({ until: WAKE, notifiedAt: AFTER_WAKE.toISOString() });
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

    expect(notified).toEqual(["ws"]);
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

  test("archiving drops a pending snooze", async () => {
    await addWorkspace("ws", { until: WAKE, notifiedAt: null });

    await registry.archive("ws", "2026-11-07T12:00:00.000Z");

    expect(await snoozeOf("ws")).toBeNull();
  });
});

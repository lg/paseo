import { describe, expect, it } from "vitest";
import type { WorkspaceLabelDefinition } from "@getpaseo/protocol/workspace-labels";
import type { PrHint } from "@/git/pr-hint";
import { isMetaItemCapped, resolvePrTone, selectMetaRowItems } from "./meta-items";
import type { WorkspaceServiceSummary } from "./service-summary";

const PR_HINT: PrHint = {
  url: "https://github.com/acme/app/pull/7",
  number: 7,
  state: "open",
  forge: "github",
  checksStatus: "success",
};

const SERVICE: WorkspaceServiceSummary = { name: "web", health: null };

const LABELS: WorkspaceLabelDefinition[] = [{ name: "Urgent", color: "red" }];

function select(overrides: Partial<Parameters<typeof selectMetaRowItems>[0]> = {}) {
  return selectMetaRowItems({
    currentBranch: "feature/sidebar-badges",
    hasHostBadge: true,
    prHint: PR_HINT,
    serviceSummary: SERVICE,
    labels: LABELS,
    ...overrides,
  });
}

const leadingKinds = (groups: ReturnType<typeof selectMetaRowItems>) =>
  groups.leading.map((item) => item.kind);
const trailingKinds = (groups: ReturnType<typeof selectMetaRowItems>) =>
  groups.trailing.map((item) => item.kind);

describe("selectMetaRowItems", () => {
  it("groups leading items (host, branch, services, labels) separately from the combined trailing change request", () => {
    const groups = select();
    expect(leadingKinds(groups)).toEqual(["host", "branch", "services", "labels"]);
    expect(trailingKinds(groups)).toEqual(["changeRequest"]);
  });

  it("carries only the branch name on the branch item", () => {
    expect(select().leading.find((item) => item.kind === "branch")).toEqual({
      kind: "branch",
      name: "feature/sidebar-badges",
    });
  });

  it("omits what the workspace does not have", () => {
    expect(
      select({
        currentBranch: null,
        hasHostBadge: false,
        prHint: null,
        serviceSummary: null,
        labels: [],
      }),
    ).toEqual({ leading: [], trailing: [] });
  });

  it("carries every label as one item, so the line keeps one separator however many there are", () => {
    const labels: WorkspaceLabelDefinition[] = [
      { name: "Urgent", color: "red" },
      { name: "Backend", color: "sky" },
    ];
    expect(select({ labels }).leading.at(-1)).toEqual({ kind: "labels", labels });
  });

  it("attaches the resolved check summary to an open change request", () => {
    expect(select().trailing).toEqual([
      {
        kind: "changeRequest",
        hint: PR_HINT,
        checks: { state: "passed", completed: 1, total: 1 },
      },
    ]);
  });

  it("omits checks on merged and closed change requests", () => {
    expect(select({ prHint: { ...PR_HINT, state: "merged" } }).trailing).toEqual([
      {
        kind: "changeRequest",
        hint: { ...PR_HINT, state: "merged" },
        checks: null,
      },
    ]);
    expect(select({ prHint: { ...PR_HINT, state: "closed" } }).trailing).toEqual([
      {
        kind: "changeRequest",
        hint: { ...PR_HINT, state: "closed" },
        checks: null,
      },
    ]);
  });

  it("keeps a change request whose forge reports no checks", () => {
    const prHint = { ...PR_HINT, checksStatus: undefined };
    const groups = select({ prHint });
    expect(leadingKinds(groups)).toEqual(["host", "branch", "services", "labels"]);
    expect(groups.trailing).toEqual([{ kind: "changeRequest", hint: prHint, checks: null }]);
  });

  it("places an active snooze wake first in the leading group", () => {
    const wake = {
      kind: "time" as const,
      wokeAt: new Date("2026-11-07T18:00:00.000Z"),
      reason: null,
    };
    const groups = select({ snoozeWake: wake });
    expect(leadingKinds(groups)).toEqual(["snoozeWake", "host", "branch", "services", "labels"]);
    expect(groups.leading[0]).toEqual({ kind: "snoozeWake", wake });
  });

  it("suppresses the scheduled hint while an unacknowledged snooze wake cue is active", () => {
    const wake = {
      kind: "schedule" as const,
      wokeAt: new Date("2026-11-07T18:00:00.000Z"),
      reason: null,
    };
    const woken = select({ snoozeWake: wake, scheduledHint: "10pm" });
    expect(leadingKinds(woken)).toEqual(["snoozeWake", "host", "branch", "services", "labels"]);

    const idle = select({ snoozeWake: null, scheduledHint: "10pm" });
    expect(leadingKinds(idle)).toEqual(["host", "schedule", "branch", "services", "labels"]);
    expect(idle.leading[1]).toEqual({ kind: "schedule", label: "10pm" });
  });
});

describe("isMetaItemCapped", () => {
  const capped = (items: ReturnType<typeof selectMetaRowItems>["leading"]) =>
    items.map((_, index) => isMetaItemCapped(items, index));

  it("caps the host while the branch follows it in the leading group", () => {
    expect(capped(select({ serviceSummary: null, labels: [] }).leading)).toEqual([true, false]);
  });

  it("does not cap a branch just because a change request sits in the trailing group", () => {
    expect(
      capped(select({ hasHostBadge: false, serviceSummary: null, labels: [] }).leading),
    ).toEqual([false]);
  });

  it("lets the last leading item fill the remaining space, whichever it is", () => {
    expect(
      capped(
        select({ currentBranch: null, prHint: null, serviceSummary: null, labels: [] }).leading,
      ),
    ).toEqual([false]);
    expect(capped(select({ prHint: null, labels: [] }).leading)).toEqual([true, true, false]);
  });

  it("never caps labels", () => {
    expect(capped(select().leading)).toEqual([true, true, true, false]);
  });
});

describe("resolvePrTone", () => {
  it("maps open check states to semantic status tones and open without checks to muted", () => {
    expect(resolvePrTone(PR_HINT, { state: "passed", completed: 1, total: 1 })).toBe("success");
    expect(resolvePrTone(PR_HINT, { state: "failed", completed: 1, total: 1 })).toBe("danger");
    expect(resolvePrTone(PR_HINT, { state: "running", completed: 1, total: 2 })).toBe("warning");
    expect(resolvePrTone(PR_HINT, null)).toBe("muted");
  });

  it("maps merged PRs to merged and closed PRs to muted regardless of checks", () => {
    expect(
      resolvePrTone({ ...PR_HINT, state: "merged" }, { state: "passed", completed: 1, total: 1 }),
    ).toBe("merged");
    expect(
      resolvePrTone({ ...PR_HINT, state: "closed" }, { state: "failed", completed: 1, total: 1 }),
    ).toBe("muted");
  });
});

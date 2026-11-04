import { describe, expect, it } from "vitest";
import type { WorkspaceLabelDefinition } from "@getpaseo/protocol/workspace-labels";
import type { PrHint } from "@/git/pr-hint";
import { selectMetaRowItems } from "./meta-items";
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
    isCompact: false,
    hasHostBadge: true,
    prHint: PR_HINT,
    serviceSummary: SERVICE,
    labels: LABELS,
    ...overrides,
  });
}

const kinds = (items: ReturnType<typeof selectMetaRowItems>) => items.map((item) => item.kind);

describe("selectMetaRowItems", () => {
  it("reads the branch, then the host, the change, its state, what is running, then labels", () => {
    expect(kinds(select())).toEqual([
      "branch",
      "host",
      "changeRequest",
      "checks",
      "services",
      "labels",
    ]);
  });

  it("carries the worktree slug on the branch item only when it differs", () => {
    expect(select({ worktreeSlug: "rural-pug" })[0]).toEqual({
      kind: "branch",
      name: "feature/sidebar-badges",
      worktreeSlug: "rural-pug",
    });
    expect(select({ currentBranch: "rural-pug", worktreeSlug: "rural-pug" })[0]).toMatchObject({
      worktreeSlug: null,
    });
    expect(select()[0]).toMatchObject({ worktreeSlug: null });
  });

  it("leaves the worktree slug off a compact row and keeps the host after the branch", () => {
    const items = select({ worktreeSlug: "rural-pug", isCompact: true });
    expect(items[0]).toEqual({
      kind: "branch",
      name: "feature/sidebar-badges",
      worktreeSlug: null,
    });
    expect(kinds(items).slice(0, 2)).toEqual(["branch", "host"]);
  });

  it("omits what the workspace does not have", () => {
    expect(
      kinds(
        select({
          currentBranch: null,
          hasHostBadge: false,
          prHint: null,
          serviceSummary: null,
          labels: [],
        }),
      ),
    ).toEqual([]);
  });

  it("carries every label as one item, so the line keeps one separator however many there are", () => {
    const labels: WorkspaceLabelDefinition[] = [
      { name: "Urgent", color: "red" },
      { name: "Backend", color: "sky" },
    ];
    expect(select({ labels }).at(-1)).toEqual({ kind: "labels", labels });
  });

  it("carries the resolved check summary rather than the raw hint", () => {
    const checks = select().find((item) => item.kind === "checks");
    expect(checks).toEqual({
      kind: "checks",
      summary: { state: "passed", completed: 1, total: 1 },
    });
  });

  it("keeps a change request whose forge reports no checks", () => {
    const items = select({ prHint: { ...PR_HINT, checksStatus: undefined } });
    expect(kinds(items)).toEqual(["branch", "host", "changeRequest", "services", "labels"]);
  });
});

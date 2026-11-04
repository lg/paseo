import { describe, expect, it } from "vitest";
import type { WorkspaceLabelDefinition } from "@getpaseo/protocol/workspace-labels";
import type { PrHint } from "@/git/pr-hint";
import { isMetaItemCapped, selectMetaRowItems } from "./meta-items";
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

const kinds = (items: ReturnType<typeof selectMetaRowItems>) => items.map((item) => item.kind);

describe("selectMetaRowItems", () => {
  it("reads the host, then the branch, the change, its state, what is running, then labels", () => {
    expect(kinds(select())).toEqual([
      "host",
      "branch",
      "changeRequest",
      "checks",
      "services",
      "labels",
    ]);
  });

  it("carries only the branch name on the branch item", () => {
    expect(select().find((item) => item.kind === "branch")).toEqual({
      kind: "branch",
      name: "feature/sidebar-badges",
    });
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
    expect(kinds(items)).toEqual(["host", "branch", "changeRequest", "services", "labels"]);
  });
});

describe("isMetaItemCapped", () => {
  const capped = (items: ReturnType<typeof selectMetaRowItems>) =>
    items.map((_, index) => isMetaItemCapped(items, index));

  it("caps the host and the branch while more of the line follows them", () => {
    expect(capped(select({ prHint: null, serviceSummary: null, labels: [] }))).toEqual([
      true,
      false,
    ]);
  });

  it("lets the last item run to the edge, whichever it is", () => {
    expect(
      capped(select({ currentBranch: null, prHint: null, serviceSummary: null, labels: [] })),
    ).toEqual([false]);
    expect(capped(select({ prHint: null, labels: [] }))).toEqual([true, true, false]);
  });

  it("never caps items that are always short", () => {
    expect(capped(select())).toEqual([true, true, false, false, true, false]);
  });
});

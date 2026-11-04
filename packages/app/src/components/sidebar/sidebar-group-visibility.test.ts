import { describe, expect, it } from "vitest";
import type { SidebarStateBucket } from "@/hooks/sidebar-workspaces-view-model";
import type { ActiveWorkspaceSelection } from "@/stores/last-workspace-selection";
import {
  selectCollapsedSidebarGroupRows,
  selectSidebarGroupVisibility,
  shouldShowSidebarNoTasks,
  type SidebarGroupItem,
  type SidebarGroupVisibilityPolicy,
} from "./sidebar-group-visibility";

interface Item extends SidebarGroupItem {
  id: number;
  statusBucket: SidebarStateBucket;
}

const serverId = "host-a";

function rows(statuses: readonly SidebarStateBucket[], rowServerId = serverId): Item[] {
  return statuses.map((statusBucket, index) => ({
    id: index + 1,
    serverId: rowServerId,
    workspaceId: `workspace-${index + 1}`,
    statusBucket,
  }));
}

const workspacePolicy: SidebarGroupVisibilityPolicy<Item> = {
  kind: "workspaces",
  getStatusBucket: (item) => item.statusBucket,
};

function selectionFor(item: SidebarGroupItem): ActiveWorkspaceSelection {
  return { serverId: item.serverId, workspaceId: item.workspaceId };
}

describe("selectSidebarGroupVisibility", () => {
  it("leads with a hidden open row while keeping the baseline order", () => {
    const items = rows(Array(9).fill("done"));
    const result = selectSidebarGroupVisibility({
      items,
      expanded: false,
      policy: workspacePolicy,
      selection: selectionFor(items[8]!),
    });

    expect(result.leadingItem).toBe(items[8]);
    expect(result.visibleItems).toEqual(items.slice(0, 7));
    expect(result.canToggle).toBe(true);
  });

  it("leaves selected rows in place when they are already in the baseline", () => {
    const items = rows([...Array(8).fill("done"), "running", "done"]);
    const expected = [...items.slice(0, 7), items[8]];

    for (const selectedIndex of [2, 8]) {
      const result = selectSidebarGroupVisibility({
        items,
        expanded: false,
        policy: workspacePolicy,
        selection: selectionFor(items[selectedIndex]!),
      });

      expect(result.leadingItem).toBeNull();
      expect(result.visibleItems).toEqual(expected);
      expect(result.canToggle).toBe(true);
    }
  });

  it("shows the whole group without a toggle when the open row is the only hidden row", () => {
    const items = rows(Array(8).fill("done"));
    const result = selectSidebarGroupVisibility({
      items,
      expanded: false,
      policy: workspacePolicy,
      selection: selectionFor(items[7]!),
    });

    expect(result.leadingItem).toBeNull();
    expect(result.visibleItems).toEqual(items);
    expect(result.canToggle).toBe(false);
  });

  it("keeps expanded groups in their original order", () => {
    const items = rows(Array(9).fill("done"));
    const result = selectSidebarGroupVisibility({
      items,
      expanded: true,
      policy: workspacePolicy,
      selection: selectionFor(items[8]!),
    });

    expect(result.leadingItem).toBeNull();
    expect(result.visibleItems).toEqual(items);
    expect(result.canToggle).toBe(true);
  });

  it("applies the twenty-row limit to pinned groups", () => {
    const items = rows(Array(22).fill("done"));
    const result = selectSidebarGroupVisibility({
      items,
      expanded: false,
      policy: { kind: "pinned" },
      selection: selectionFor(items[21]!),
    });

    expect(result.leadingItem).toBe(items[21]);
    expect(result.visibleItems).toEqual(items.slice(0, 20));
    expect(result.canToggle).toBe(true);
  });

  it("preserves the current limit when selection is null", () => {
    const items = rows(Array(8).fill("done"));
    const result = selectSidebarGroupVisibility({
      items,
      expanded: false,
      policy: workspacePolicy,
      selection: null,
    });

    expect(result.leadingItem).toBeNull();
    expect(result.visibleItems).toEqual(items.slice(0, 7));
    expect(result.canToggle).toBe(true);
  });

  it("matches the open row by server and workspace identity", () => {
    const items = rows(Array(9).fill("done"), "host-b");
    const result = selectSidebarGroupVisibility({
      items,
      expanded: false,
      policy: workspacePolicy,
      selection: { serverId: serverId, workspaceId: items[8]!.workspaceId },
    });

    expect(result.leadingItem).toBeNull();
    expect(result.visibleItems).toEqual(items.slice(0, 7));
    expect(result.canToggle).toBe(true);
  });
});

const collapsedRows = [
  { serverId: "a", workspaceId: "1" },
  { serverId: "a", workspaceId: "2" },
  { serverId: "b", workspaceId: "2" },
];

describe("selectCollapsedSidebarGroupRows", () => {
  it("keeps only the selected workspace", () => {
    expect(
      selectCollapsedSidebarGroupRows(collapsedRows, { serverId: "b", workspaceId: "2" }),
    ).toEqual([{ serverId: "b", workspaceId: "2" }]);
  });

  it("shows nothing when the selected workspace is in another group", () => {
    expect(
      selectCollapsedSidebarGroupRows(collapsedRows, { serverId: "c", workspaceId: "1" }),
    ).toEqual([]);
  });

  it("shows nothing when no workspace is selected", () => {
    expect(selectCollapsedSidebarGroupRows(collapsedRows, null)).toEqual([]);
  });
});

describe("shouldShowSidebarNoTasks", () => {
  const empty = { topGroupCount: 0, pinnedCount: 0, filterEmpty: false, drawerExpanded: false };

  it("shows when no group above the drawers or pinned row is left", () => {
    expect(shouldShowSidebarNoTasks(empty)).toBe(true);
  });

  it("hides while a group above the drawers or a pinned row is on screen", () => {
    expect(shouldShowSidebarNoTasks({ ...empty, topGroupCount: 1 })).toBe(false);
    expect(shouldShowSidebarNoTasks({ ...empty, pinnedCount: 1 })).toBe(false);
  });

  it("leaves a filtered-out list to the filter's empty state", () => {
    expect(shouldShowSidebarNoTasks({ ...empty, filterEmpty: true })).toBe(false);
  });

  it("gives the room to an open drawer", () => {
    expect(shouldShowSidebarNoTasks({ ...empty, drawerExpanded: true })).toBe(false);
  });
});

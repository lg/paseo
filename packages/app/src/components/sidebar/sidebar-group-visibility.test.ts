import { describe, expect, it } from "vitest";
import { selectCollapsedSidebarGroupRows } from "./sidebar-group-visibility";

const rows = [
  { serverId: "a", workspaceId: "1" },
  { serverId: "a", workspaceId: "2" },
  { serverId: "b", workspaceId: "2" },
];

describe("selectCollapsedSidebarGroupRows", () => {
  it("keeps only the selected workspace", () => {
    expect(selectCollapsedSidebarGroupRows(rows, { serverId: "b", workspaceId: "2" })).toEqual([
      { serverId: "b", workspaceId: "2" },
    ]);
  });

  it("shows nothing when the selected workspace is in another group", () => {
    expect(selectCollapsedSidebarGroupRows(rows, { serverId: "c", workspaceId: "1" })).toEqual([]);
  });

  it("shows nothing when no workspace is selected", () => {
    expect(selectCollapsedSidebarGroupRows(rows, null)).toEqual([]);
  });
});

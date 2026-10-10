import { describe, expect, it } from "vitest";
import { isSidebarFlipRow, planSidebarRowFlip } from "@/components/sidebar/sidebar-row-flip";

describe("planSidebarRowFlip", () => {
  it("slides moved rows back from their old position and fades in new rows", () => {
    const before = new Map([
      ["project-a", 0],
      ["workspace-1", 38],
      ["project-b", 76],
    ]);
    const after = new Map([
      ["project-b", 0],
      ["project-a", 38],
      ["workspace-2", 76],
      ["workspace-1", 114],
    ]);

    expect(planSidebarRowFlip(before, after)).toEqual({
      moves: [
        { key: "project-b", offsetY: 76 },
        { key: "project-a", offsetY: -38 },
        { key: "workspace-1", offsetY: -76 },
      ],
      enters: ["workspace-2"],
    });
  });

  it("leaves rows that stayed put, ignoring sub-pixel drift", () => {
    const before = new Map([
      ["project-a", 0],
      ["workspace-1", 38],
    ]);
    const after = new Map([
      ["project-a", 0],
      ["workspace-1", 38.4],
    ]);

    expect(planSidebarRowFlip(before, after)).toEqual({ moves: [], enters: [] });
  });

  it("animates nothing when the list had no rows before, like on first load", () => {
    const after = new Map([
      ["project-a", 0],
      ["workspace-1", 38],
    ]);

    expect(planSidebarRowFlip(new Map(), after)).toEqual({ moves: [], enters: [] });
  });
});

describe("isSidebarFlipRow", () => {
  it("matches rows and headers", () => {
    expect(
      [
        "sidebar-workspace-row-srv:wks_1",
        "sidebar-project-row-proj-a",
        "sidebar-project-new-workspace-row-proj-a",
        "sidebar-project-show-more-proj-a",
        "sidebar-status-group-running",
        "sidebar-status-group-show-more-running",
        "sidebar-pinned-section-header",
        "sidebar-pinned-show-more",
      ].filter(isSidebarFlipRow),
    ).toHaveLength(8);
  });

  it("skips containers that hold rows, so no row moves twice", () => {
    expect(
      [
        "sidebar-status-group-rows-running",
        "sidebar-workspace-list-proj-a",
        "sidebar-pinned-section",
        "sidebar-pinned-list",
        "sidebar-project-list",
        "sidebar-project-kebab-proj-a",
      ].filter(isSidebarFlipRow),
    ).toEqual([]);
  });
});

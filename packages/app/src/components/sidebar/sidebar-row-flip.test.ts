import { describe, expect, it } from "vitest";
import {
  isSidebarFlipRow,
  planNativeSidebarRowFlip,
  planSidebarRowFlip,
} from "@/components/sidebar/sidebar-row-flip";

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
        "sidebar-status-group-running",
        "sidebar-status-group-show-more-running",
        "sidebar-pinned-section-header",
        "sidebar-pinned-show-more",
      ].filter(isSidebarFlipRow),
    ).toHaveLength(5);
  });

  it("skips containers that hold rows, so no row moves twice", () => {
    expect(
      ["sidebar-status-group-rows-running", "sidebar-pinned-section", "sidebar-pinned-list"].filter(
        isSidebarFlipRow,
      ),
    ).toEqual([]);
  });
});

describe("planNativeSidebarRowFlip", () => {
  const list = (top: number) => ({ top, inDrawer: false });
  const drawer = (top: number) => ({ top, inDrawer: true });

  it("slides list rows and fades in new ones", () => {
    const before = new Map([
      ["workspace:a", list(0)],
      ["workspace:b", list(38)],
    ]);
    const after = new Map([
      ["workspace:c", list(0)],
      ["workspace:a", list(38)],
      ["workspace:b", list(76)],
    ]);

    expect(planNativeSidebarRowFlip(before, after)).toEqual({
      moves: [
        { key: "workspace:a", offsetY: -38 },
        { key: "workspace:b", offsetY: -38 },
      ],
      enters: ["workspace:c"],
    });
  });

  it("only fades in a row that arrives in a drawer, and leaves drawer rows that shift alone", () => {
    const before = new Map([
      ["workspace:a", list(0)],
      ["workspace:b", drawer(500)],
    ]);
    const after = new Map([
      ["workspace:a", drawer(460)],
      ["workspace:b", drawer(498)],
    ]);

    expect(planNativeSidebarRowFlip(before, after)).toEqual({
      moves: [],
      enters: ["workspace:a"],
    });
  });

  it("fades in a row that leaves a drawer for the list", () => {
    const before = new Map([["workspace:a", drawer(500)]]);
    const after = new Map([["workspace:a", list(0)]]);

    expect(planNativeSidebarRowFlip(before, after)).toEqual({
      moves: [],
      enters: ["workspace:a"],
    });
  });

  it("animates nothing on the first load", () => {
    expect(planNativeSidebarRowFlip(new Map(), new Map([["workspace:a", list(0)]]))).toEqual({
      moves: [],
      enters: [],
    });
  });
});

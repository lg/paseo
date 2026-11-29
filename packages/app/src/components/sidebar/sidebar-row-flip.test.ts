import { describe, expect, it } from "vitest";
import {
  isSidebarDrawerSection,
  isSidebarFlipRow,
  planNativeSidebarRowFlip,
  planSidebarDrawerFlip,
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
        "sidebar-pinned-section-header",
        "sidebar-pinned-show-more",
      ].filter(isSidebarFlipRow),
    ).toHaveLength(4);
  });

  it("skips containers that hold rows, so no row moves twice", () => {
    expect(
      [
        "sidebar-status-group-rows-running",
        "sidebar-status-group-collapsed-rows-running",
        "sidebar-pinned-section",
        "sidebar-pinned-list",
      ].filter(isSidebarFlipRow),
    ).toEqual([]);
  });
});

describe("planSidebarDrawerFlip", () => {
  const drawer = (top: number, height: number, clipping = false) => ({ top, height, clipping });

  it("matches drawer section testIDs", () => {
    expect(isSidebarDrawerSection("sidebar-running-section")).toBe(true);
    expect(isSidebarDrawerSection("sidebar-scheduled-section")).toBe(true);
    expect(isSidebarDrawerSection("sidebar-archived-section")).toBe(true);
    expect(isSidebarDrawerSection("sidebar-status-group-archived")).toBe(false);
    expect(isSidebarDrawerSection("sidebar-archived-rows-scroll")).toBe(false);
  });

  it("clips a drawer that grows upward while sliding drawers above it as rigid units", () => {
    const before = new Map([
      ["sidebar-scheduled-section", drawer(660, 30)],
      ["sidebar-archived-section", drawer(690, 30)],
    ]);
    const after = new Map([
      ["sidebar-scheduled-section", drawer(628, 30)],
      ["sidebar-archived-section", drawer(658, 62)],
    ]);

    expect(planSidebarDrawerFlip(before, after, true)).toEqual([
      { key: "sidebar-scheduled-section", offsetY: 32, clipChildren: false },
      { key: "sidebar-archived-section", offsetY: 32, clipChildren: true },
    ]);
  });

  it("slides drawers down without clipping when a collapsed row leaves", () => {
    const before = new Map([
      ["sidebar-scheduled-section", drawer(628, 30)],
      ["sidebar-archived-section", drawer(658, 62)],
    ]);
    const after = new Map([
      ["sidebar-scheduled-section", drawer(660, 30)],
      ["sidebar-archived-section", drawer(690, 30)],
    ]);

    expect(planSidebarDrawerFlip(before, after, true)).toEqual([
      { key: "sidebar-scheduled-section", offsetY: -32, clipChildren: false },
      { key: "sidebar-archived-section", offsetY: -32, clipChildren: false },
    ]);
  });

  it("keeps clipping a drawer that re-renders mid-slide", () => {
    const before = new Map([["sidebar-archived-section", drawer(674, 62, true)]]);
    const after = new Map([["sidebar-archived-section", drawer(658, 62, false)]]);

    expect(planSidebarDrawerFlip(before, after, true)).toEqual([
      { key: "sidebar-archived-section", offsetY: 16, clipChildren: true },
    ]);
  });

  it("slides a newly mounted drawer up from its bottom edge", () => {
    const before = new Map([["sidebar-scheduled-section", drawer(690, 30)]]);
    const after = new Map([
      ["sidebar-scheduled-section", drawer(660, 30)],
      ["sidebar-archived-section", drawer(690, 30)],
    ]);

    expect(planSidebarDrawerFlip(before, after, true)).toEqual([
      { key: "sidebar-scheduled-section", offsetY: 30, clipChildren: false },
      { key: "sidebar-archived-section", offsetY: 30, clipChildren: true },
    ]);
  });

  it("animates nothing on first load", () => {
    const after = new Map([["sidebar-archived-section", drawer(690, 30)]]);

    expect(planSidebarDrawerFlip(new Map(), after, false)).toEqual([]);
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

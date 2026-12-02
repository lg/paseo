import { describe, expect, it } from "vitest";
import {
  isSidebarFlipRow,
  planSidebarRowFlip,
  RemovedRowMemory,
  sidebarFlipKey,
} from "@/components/sidebar/sidebar-row-flip";

describe("archived sidebar rows", () => {
  it("flip the archived rows and day dividers, not the section around them", () => {
    expect(isSidebarFlipRow("sidebar-archived-row-srv:wks_1")).toBe(true);
    expect(isSidebarFlipRow("sidebar-archived-day-2026-10-9")).toBe(true);
    expect(isSidebarFlipRow("sidebar-archived-section")).toBe(false);
    expect(isSidebarFlipRow("sidebar-archived-rows-scroll")).toBe(false);
  });

  it("share the live row's key for archived and snoozed rows so they glide into drawers", () => {
    expect(sidebarFlipKey("sidebar-archived-row-srv:wks_1")).toBe(
      sidebarFlipKey("sidebar-workspace-row-srv:wks_1"),
    );
    expect(sidebarFlipKey("sidebar-snoozed-row-srv:wks_1")).toBe(
      sidebarFlipKey("sidebar-workspace-row-srv:wks_1"),
    );
    expect(sidebarFlipKey("sidebar-status-group-done")).toBe("sidebar-status-group-done");
  });

  it("flip snoozed rows, not their menu controls", () => {
    expect(isSidebarFlipRow("sidebar-snoozed-row-srv:wks_1")).toBe(true);
    expect(isSidebarFlipRow("sidebar-snoozed-kebab-srv:wks_1")).toBe(false);
  });
});

describe("RemovedRowMemory", () => {
  it("lets a row that comes back soon after under the same key slide from its old spot", () => {
    const memory = new RemovedRowMemory();
    memory.update(
      new Map([
        ["sidebar-workspace-row-srv:wks_1", 100],
        ["sidebar-workspace-row-srv:wks_2", 138],
      ]),
      new Map([["sidebar-workspace-row-srv:wks_2", 100]]),
      0,
    );

    const before = memory.withRemembered(new Map([["sidebar-workspace-row-srv:wks_2", 100]]), 50);
    const after = new Map([
      ["sidebar-workspace-row-srv:wks_2", 100],
      ["sidebar-workspace-row-srv:wks_1", 400],
    ]);

    expect(planSidebarRowFlip(before, after)).toEqual({
      moves: [{ key: "sidebar-workspace-row-srv:wks_1", offsetY: -300 }],
      enters: [],
    });
  });

  it("forgets a removed row after a second", () => {
    const memory = new RemovedRowMemory();
    memory.update(new Map([["row", 100]]), new Map(), 0);

    expect(memory.withRemembered(new Map(), 1500)).toEqual(new Map());
  });

  it("preserves arbitrary row geometry across removal so cross-drawer flights keep drawer state", () => {
    const memory = new RemovedRowMemory<{ top: number; inDrawer: boolean }>();
    memory.update(
      new Map([["sidebar-workspace-row-srv:wks_1", { top: 92, inDrawer: false }]]),
      new Map(),
      0,
    );

    expect(memory.withRemembered(new Map(), 50)).toEqual(
      new Map([["sidebar-workspace-row-srv:wks_1", { top: 92, inDrawer: false }]]),
    );
  });
});

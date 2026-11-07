import { describe, expect, it } from "vitest";
import type { PluginSidebarGroup } from "@/plugins/sidebar-groups";
import {
  moveSidebarNavItem,
  pluginSidebarNavKey,
  resolveSidebarNavItems,
  setSidebarNavItemVisible,
  type SidebarNavItem,
  type SidebarNavPreference,
} from "./model";

function group(pluginId: string, contributionId: string): PluginSidebarGroup {
  return {
    kind: "item",
    key: `${pluginId}/sidebar/${contributionId}`,
    pluginId,
    contributionId,
    title: contributionId,
    targets: [],
  };
}

const kanban = group("kanban", "board");
const notes = group("notes", "inbox");
const sync = group("sync", "status");
const kanbanKey = pluginSidebarNavKey(kanban);
const notesKey = pluginSidebarNavKey(notes);
const syncKey = pluginSidebarNavKey(sync);

function summarize(items: readonly SidebarNavItem[]): SidebarNavPreference[] {
  return items.map(({ key, visible }) => ({ key, visible }));
}

describe("resolveSidebarNavItems", () => {
  it("yields plugin items, all visible, when nothing is stored", () => {
    const items = resolveSidebarNavItems({ pluginGroups: [kanban, notes], preferences: [] });

    expect(summarize(items)).toEqual([
      { key: kanbanKey, visible: true },
      { key: notesKey, visible: true },
    ]);
    expect(items[0]).toEqual({ key: kanbanKey, group: kanban, visible: true });
  });

  it("keeps the stored order and appends newly available items as visible", () => {
    const items = resolveSidebarNavItems({
      pluginGroups: [kanban, notes, sync],
      preferences: [
        { key: notesKey, visible: false },
        { key: kanbanKey, visible: true },
      ],
    });

    expect(summarize(items)).toEqual([
      { key: notesKey, visible: false },
      { key: kanbanKey, visible: true },
      { key: syncKey, visible: true },
    ]);
  });

  it("skips keys that are unknown or not currently available", () => {
    const items = resolveSidebarNavItems({
      pluginGroups: [kanban],
      preferences: [
        { key: notesKey, visible: false },
        { key: "bogus", visible: true },
        // New workspace, Search, History, Schedules and the footer icons were built-in items
        // once; old settings still list them.
        { key: "new-workspace", visible: true },
        { key: "search", visible: true },
        { key: "schedules", visible: true },
        { key: "hosts", visible: false },
      ],
    });

    expect(summarize(items)).toEqual([{ key: kanbanKey, visible: true }]);
  });

  it("lets the first of duplicate keys win", () => {
    const items = resolveSidebarNavItems({
      pluginGroups: [kanban],
      preferences: [
        { key: kanbanKey, visible: false },
        { key: kanbanKey, visible: true },
      ],
    });

    expect(summarize(items)).toEqual([{ key: kanbanKey, visible: false }]);
  });
});

describe("setSidebarNavItemVisible", () => {
  it("toggles one item and writes the full resolved order", () => {
    const items = resolveSidebarNavItems({ pluginGroups: [kanban, sync], preferences: [] });

    const next = setSidebarNavItemVisible({ items, key: syncKey, visible: false, previous: [] });

    expect(next).toEqual([
      { key: kanbanKey, visible: true },
      { key: syncKey, visible: false },
    ]);
  });

  it("keeps an unavailable plugin in its configured position", () => {
    const previous: SidebarNavPreference[] = [
      { key: kanbanKey, visible: true },
      { key: notesKey, visible: false },
      { key: syncKey, visible: true },
    ];
    const items = resolveSidebarNavItems({ pluginGroups: [kanban, sync], preferences: previous });

    const next = setSidebarNavItemVisible({ items, key: syncKey, visible: false, previous });

    expect(next).toEqual([
      { key: kanbanKey, visible: true },
      { key: notesKey, visible: false },
      { key: syncKey, visible: false },
    ]);
    expect(
      summarize(resolveSidebarNavItems({ pluginGroups: [kanban, notes, sync], preferences: next })),
    ).toEqual(next);
  });

  it("returns the normalized list unchanged for an unknown key", () => {
    const items = resolveSidebarNavItems({ pluginGroups: [kanban], preferences: [] });

    const next = setSidebarNavItemVisible({ items, key: "bogus", visible: false, previous: [] });

    expect(next).toEqual(summarize(items));
  });
});

describe("moveSidebarNavItem", () => {
  const items = resolveSidebarNavItems({ pluginGroups: [kanban, notes, sync], preferences: [] });

  it("moves an item up", () => {
    const next = moveSidebarNavItem({ items, key: notesKey, direction: "up", previous: [] });

    expect(next.map((preference) => preference.key)).toEqual([notesKey, kanbanKey, syncKey]);
  });

  it("moves an item down", () => {
    const next = moveSidebarNavItem({ items, key: notesKey, direction: "down", previous: [] });

    expect(next.map((preference) => preference.key)).toEqual([kanbanKey, syncKey, notesKey]);
  });

  it("leaves the order alone at the boundaries", () => {
    const first = moveSidebarNavItem({ items, key: kanbanKey, direction: "up", previous: [] });
    const last = moveSidebarNavItem({ items, key: syncKey, direction: "down", previous: [] });

    expect(first).toEqual(summarize(items));
    expect(last).toEqual(summarize(items));
  });

  it("returns the normalized list unchanged for an unknown key", () => {
    const next = moveSidebarNavItem({ items, key: "bogus", direction: "down", previous: [] });

    expect(next).toEqual(summarize(items));
  });

  it("drops duplicate carried-over keys", () => {
    const status = group("status", "health");
    const statusKey = pluginSidebarNavKey(status);
    const previous: SidebarNavPreference[] = [
      { key: statusKey, visible: false },
      { key: statusKey, visible: true },
    ];

    const next = moveSidebarNavItem({ items, key: notesKey, direction: "up", previous });

    expect(next.filter((preference) => preference.key === statusKey)).toEqual([
      { key: statusKey, visible: false },
    ]);
  });
});

/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React from "react";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HeadlessNativeMenu, type NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
import type { GitAction } from "@/git/policy";
import { GitActionMenuItems } from "./actions-split-button";

void testI18n;

vi.mock("../../modules/paseo-menu", () => ({
  HAS_PASEO_MENU: true,
  PaseoMenuView: () => null,
  presentMenu: vi.fn(async () => null),
}));

vi.mock("react-native-unistyles", async () => {
  const { darkTheme: theme } =
    await vi.importActual<typeof import("@/styles/theme")>("@/styles/theme");
  return {
    StyleSheet: {
      create: (factory: unknown) => (typeof factory === "function" ? factory(theme) : factory),
    },
    useUnistyles: () => ({ theme, rt: { breakpoint: "lg" } }),
    withUnistyles:
      (Component: React.ComponentType<Record<string, unknown>>) =>
      ({
        uniProps,
        ...rest
      }: {
        uniProps?: (theme: unknown, rt: unknown) => Record<string, unknown>;
      } & Record<string, unknown>) => {
        const themed = uniProps ? uniProps(theme, { breakpoint: "lg" }) : {};
        return React.createElement(Component, { ...rest, ...themed });
      },
  };
});

let latestSnapshot: NativeMenuSnapshot | null = null;
function recordSnapshot(snapshot: NativeMenuSnapshot) {
  latestSnapshot = snapshot;
}

const noop = () => undefined;

const ACTIONS: GitAction[] = [
  {
    id: "push",
    label: "Push",
    pendingLabel: "Pushing...",
    successLabel: "Pushed",
    icon: undefined,
    disabled: false,
    status: "idle",
    startsGroup: false,
    handler: noop,
  },
  {
    id: "pr",
    label: "Create PR",
    pendingLabel: "Creating PR...",
    successLabel: "PR created",
    icon: undefined,
    disabled: true,
    unavailableMessage: "Push branch first",
    status: "idle",
    startsGroup: false,
    handler: noop,
  },
  {
    id: "archive-workspace",
    label: "Archive workspace",
    pendingLabel: "Archiving...",
    successLabel: "Archived",
    icon: undefined,
    disabled: false,
    status: "idle",
    startsGroup: true,
    handler: noop,
  },
];

function summarizeActionNode(node: NativeMenuSnapshot["nodes"][number]) {
  if (node.kind !== "action") return null;
  return {
    title: node.title,
    subtitle: node.subtitle,
    systemImage: node.systemImage,
    disabled: node.disabled,
  };
}

function summarizeGroupNode(node: NativeMenuSnapshot["nodes"][number]) {
  return node.kind === "group" ? (node.children ?? []).map(summarizeActionNode) : null;
}

describe("GitActionMenuItems", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    latestSnapshot = null;
  });

  afterEach(() => {
    latestSnapshot = null;
  });

  it("collects git actions with primary grouping, SF Symbols, and unavailable subtitles for native menus", async () => {
    const onSelect = vi.fn();
    render(
      <HeadlessNativeMenu onChange={recordSnapshot}>
        <GitActionMenuItems actions={ACTIONS} onSelect={onSelect} separatePrimary />
      </HeadlessNativeMenu>,
    );
    await act(async () => {});

    expect(latestSnapshot).not.toBeNull();
    const nodes = latestSnapshot!.nodes;
    // separatePrimary splits Push (group 1), Create PR (group 2), Archive workspace (group 3 via startsGroup)
    expect(nodes.map((node) => node.kind)).toEqual(["group", "group", "group"]);

    const groups = nodes.map(summarizeGroupNode);

    expect(groups).toEqual([
      [
        {
          title: "Push",
          subtitle: undefined,
          systemImage: "arrow.up.circle",
          disabled: false,
        },
      ],
      [
        {
          title: "Create PR",
          subtitle: "Push branch first",
          systemImage: "arrow.triangle.pull",
          disabled: true,
        },
      ],
      [
        {
          title: "Archive workspace",
          subtitle: undefined,
          systemImage: "archivebox",
          disabled: false,
        },
      ],
    ]);

    const firstGroup = nodes[0];
    const firstAction = firstGroup?.kind === "group" ? firstGroup.children?.[0] : undefined;
    if (firstAction?.kind === "action") {
      latestSnapshot!.select(firstAction.id);
    }
    expect(onSelect).toHaveBeenCalledWith(ACTIONS[0]);
  });
});

/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React from "react";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Zap } from "lucide-react-native";
import { HeadlessNativeMenu, type NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
import type { PaseoMenuNode } from "../../../modules/paseo-menu";
import { useComposerControlsMenu, type ComposerControlsMenuInput } from "./controls-menu";

void testI18n;

vi.mock("../../../modules/paseo-menu", () => ({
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

function ControlsMenuHarness({ input }: { input: ComposerControlsMenuInput }) {
  const menu = useComposerControlsMenu(input);
  return (
    <HeadlessNativeMenu pages={menu.pages} onChange={recordSnapshot}>
      {menu.rows}
    </HeadlessNativeMenu>
  );
}

const noop = () => undefined;

const SAMPLE_INPUT: ComposerControlsMenuInput = {
  providers: [
    {
      id: "codex",
      label: "Codex",
      modelSelection: {
        kind: "models",
        rows: [
          {
            favoriteKey: "codex:gpt-5.4",
            provider: "codex",
            providerLabel: "Codex",
            modelId: "gpt-5.4",
            modelLabel: "GPT-5.4",
            description: "",
          },
        ],
      },
    },
  ],
  selectedProvider: "codex",
  selectedModel: "gpt-5.4",
  canSwitchProvider: false,
  profiles: null,
  onSelectModel: noop,
  controls: {
    thinkingItems: [
      {
        type: "select",
        id: "thinking",
        title: "Reasoning",
        icon: Zap,
        value: "high",
        choices: [
          { value: "low", label: "Low", systemImage: "gauge.with.dots.needle.33percent" },
          { value: "high", label: "High", systemImage: "gauge.with.dots.needle.100percent" },
        ],
        onChange: noop,
      },
    ],
    featureItems: [
      {
        type: "toggle",
        id: "fast_mode",
        title: "Fast mode",
        icon: Zap,
        value: true,
        onChange: noop,
      },
      {
        type: "select",
        id: "sandbox",
        title: "Sandbox",
        icon: Zap,
        value: "workspace-write",
        choices: [
          { value: "read-only", label: "Read only", systemImage: "lock" },
          { value: "workspace-write", label: "Workspace write", systemImage: "pencil" },
        ],
        onChange: noop,
      },
      {
        type: "action",
        id: "compact",
        title: "Compact context",
        icon: Zap,
        onPress: noop,
      },
    ],
    modeControl: {
      provider: "codex",
      providerDefinitions: [],
      selectedModeId: "auto",
      modeOptions: [
        { id: "plan", label: "Plan" },
        { id: "auto", label: "Auto" },
      ],
      onSelectMode: noop,
    },
  },
};

function findNode(nodes: readonly PaseoMenuNode[], title: string): PaseoMenuNode | undefined {
  for (const node of nodes) {
    if (node.kind === "action" && node.title === title) return node;
    if (node.kind === "submenu") {
      if (node.title === title) return node;
      const nested = findNode(node.children ?? [], title);
      if (nested) return nested;
    }
    if (node.kind === "group") {
      const nested = findNode(node.children ?? [], title);
      if (nested) return nested;
    }
  }
  return undefined;
}

describe("useComposerControlsMenu", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    latestSnapshot = null;
  });

  afterEach(() => {
    latestSnapshot = null;
  });

  it("exposes every shared AgentSheetControls item (thinking, mode, toggle, select, action) in the native menu", async () => {
    render(<ControlsMenuHarness input={SAMPLE_INPUT} />);
    await act(async () => {});

    expect(latestSnapshot).not.toBeNull();
    const nodes = latestSnapshot!.nodes;

    const reasoning = findNode(nodes, "Reasoning");
    expect(reasoning?.kind).toBe("submenu");
    if (reasoning?.kind === "submenu") {
      expect(reasoning.subtitle).toBe("High");
      expect(reasoning.systemImage).toBe("gauge.with.dots.needle.100percent");
      expect(
        (reasoning.children ?? []).map((child) =>
          child.kind === "action" ? { title: child.title, checked: child.checked } : null,
        ),
      ).toEqual([
        { title: "Low", checked: false },
        { title: "High", checked: true },
      ]);
    }

    const mode = findNode(nodes, "Mode");
    expect(mode?.kind).toBe("submenu");

    const fastMode = findNode(nodes, "Fast mode");
    expect(fastMode?.kind).toBe("action");
    if (fastMode?.kind === "action") {
      expect(fastMode.checked).toBe(true);
    }

    const sandbox = findNode(nodes, "Sandbox");
    expect(sandbox?.kind).toBe("submenu");
    if (sandbox?.kind === "submenu") {
      expect(sandbox.subtitle).toBe("Workspace write");
      expect(sandbox.systemImage).toBe("pencil");
    }

    const compact = findNode(nodes, "Compact context");
    expect(compact?.kind).toBe("action");
  });
});

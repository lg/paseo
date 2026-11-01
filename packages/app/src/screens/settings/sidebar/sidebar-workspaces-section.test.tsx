/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React from "react";
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import type { WorkspaceLabelDefinition } from "@getpaseo/protocol/workspace-labels";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import { SidebarWorkspacesSection } from "./sidebar-workspaces-section";

void testI18n;

const { projection } = vi.hoisted(() => ({
  projection: { labels: [] as WorkspaceLabelDefinition[] },
}));

await vi.hoisted(async () => {
  (globalThis as unknown as { React: unknown }).React = await import("react");
});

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

// The real switch animates through Reanimated, which jsdom cannot run.
vi.mock("@/components/ui/switch", () => ({
  Switch: ({
    value,
    onValueChange,
    testID,
  }: {
    value: boolean;
    onValueChange: (value: boolean) => void;
    testID?: string;
  }) =>
    React.createElement("button", {
      type: "button",
      "data-testid": testID,
      "aria-checked": String(value),
      onClick: () => onValueChange(!value),
    }),
}));
vi.mock("@/workspace-labels", () => ({ useWorkspaceLabelProjection: () => projection }));
vi.mock("@/workspace-labels/manager-modal", () => ({
  WorkspaceLabelManagerModal: ({ visible }: { visible: boolean }) =>
    visible ? React.createElement("div", { "data-testid": "label-manager" }) : null,
}));

let root: Root | null = null;

function render(): void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<SidebarWorkspacesSection />);
  });
}

function query(testID: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
}

function press(testID: string): void {
  const element = query(testID);
  if (!element) throw new Error(`Missing element ${testID}`);
  act(() => {
    fireEvent.click(element);
  });
}

describe("SidebarWorkspacesSection", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.innerHTML = "";
    projection.labels = [];
    useSidebarViewStore.setState({ showBackground: false, labelFilter: { labels: [] } });
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    vi.unstubAllGlobals();
  });

  it("switches background workspaces on and off", () => {
    render();
    press("sidebar-show-background-toggle");
    expect(useSidebarViewStore.getState().showBackground).toBe(true);
    press("sidebar-show-background-toggle");
    expect(useSidebarViewStore.getState().showBackground).toBe(false);
  });

  it("has no label card without labels or an active filter", () => {
    render();
    expect(query("sidebar-label-filter-section")).toBeNull();
  });

  it("keeps the label card while a filter is active even with no labels online", () => {
    useSidebarViewStore.setState({ labelFilter: { labels: ["gone"] } });
    render();
    expect(query("sidebar-label-filter-section")).not.toBeNull();
    press("sidebar-label-filter-clear");
    expect(useSidebarViewStore.getState().labelFilter.labels).toEqual([]);
  });

  it("filters by labels and Unlabelled, clears, and opens the manager", () => {
    projection.labels = [{ name: "Urgent", color: "red" }];
    render();

    press("sidebar-label-filter-option-Urgent-toggle");
    press("sidebar-label-filter-option-unlabelled-toggle");
    expect(useSidebarViewStore.getState().labelFilter.labels).toEqual(["urgent", ""]);
    expect(query("sidebar-label-filter-option-Urgent-toggle")?.getAttribute("aria-checked")).toBe(
      "true",
    );

    press("sidebar-label-filter-clear");
    expect(useSidebarViewStore.getState().labelFilter.labels).toEqual([]);
    expect(query("sidebar-label-filter-clear")).toBeNull();

    press("sidebar-label-manage");
    expect(query("label-manager")).not.toBeNull();
  });
});

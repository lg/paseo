/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React from "react";
import { act, fireEvent } from "@testing-library/react";
import { Animated } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { ArchiveHeatMap, archiveHeatMapDays } from "@/components/archive-heat-map";
import { usePanelStore } from "@/stores/panel-store";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { buildArchiveActivity } from "@/workspace/archive-activity";

void testI18n;

await vi.hoisted(async () => {
  (globalThis as unknown as { React: unknown }).React = await import("react");
});

vi.mock("react-native-unistyles", async () => {
  const { lightTheme: theme } =
    await vi.importActual<typeof import("@/styles/theme")>("@/styles/theme");
  return {
    StyleSheet: {
      create: (factory: unknown) => (typeof factory === "function" ? factory(theme) : factory),
    },
  };
});
const layout = vi.hoisted(() => ({ compact: false, reduceMotion: false }));
vi.mock("@/constants/layout", () => ({ useIsCompactFormFactor: () => layout.compact }));
vi.mock("react-native-reanimated", () => ({
  default: { View: "div" },
  FadeIn: { duration: () => ({}) },
  FadeOut: { duration: () => ({}) },
  useReducedMotion: () => layout.reduceMotion,
}));

function at(month: number, date: number): Date {
  return new Date(2026, month - 1, date, 12);
}

// Monday, November 9 2026. Three archives on the 3rd, one on the 7th and two today, and one in June
// that only a longer chart reaches.
const ARCHIVED_AT = [at(6, 2), at(11, 3), at(11, 3), at(11, 3), at(11, 7), at(11, 9), at(11, 9)];
const ACTIVITY = buildArchiveActivity(ARCHIVED_AT, at(11, 9), 90);

let root: Root | null = null;
let container: HTMLElement | null = null;

function day(key: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-testid="archive-heat-map-day-${key}"]`,
  );
  if (!element) throw new Error(`Missing day ${key}`);
  return element;
}

function press(key: string): void {
  act(() => {
    fireEvent.click(day(key));
  });
}

function caption(): string | null | undefined {
  return document.querySelector('[data-testid="archive-heat-map-caption"]')?.textContent;
}

function render(options: { compact?: boolean; days?: number } = {}): void {
  layout.compact = options.compact ?? false;
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  const activity = options.days
    ? buildArchiveActivity(ARCHIVED_AT, at(11, 9), options.days)
    : ACTIVITY;
  act(() => {
    root?.render(<ArchiveHeatMap activity={activity} />);
  });
}

describe("archiveHeatMapDays", () => {
  it("reaches three months back until six fit at full size, then twelve", () => {
    // 36 for the weekday labels, then 21 a column less the last gap: 27 columns and 53.
    expect(archiveHeatMapDays(320)).toBe(90);
    expect(archiveHeatMapDays(599)).toBe(90);
    expect(archiveHeatMapDays(600)).toBe(182);
    expect(archiveHeatMapDays(1145)).toBe(182);
    expect(archiveHeatMapDays(1146)).toBe(364);
    expect(archiveHeatMapDays(2400)).toBe(364);
  });
});

describe("ArchiveHeatMap", () => {
  beforeEach(() => {
    layout.reduceMotion = false;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ now: at(11, 9) });
    document.body.innerHTML = "";
    useSidebarCollapsedSectionsStore.setState({
      archivedOpenRequested: false,
      archivedRevealDay: null,
    });
    usePanelStore.getState().closeDesktopAgentList();
    usePanelStore.getState().showMobileAgent();
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("says how many workspaces were archived on the hovered day", async () => {
    render();
    await act(async () => {
      fireEvent.pointerEnter(day("2026-11-3"));
      await vi.runAllTimersAsync();
    });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("3 archivedNov 3");
  });

  it("names today and an empty day in the tooltip", async () => {
    render();
    await act(async () => {
      fireEvent.pointerEnter(day("2026-11-9"));
      await vi.runAllTimersAsync();
    });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("2 archivedToday");

    await act(async () => {
      fireEvent.pointerLeave(day("2026-11-9"));
      fireEvent.pointerEnter(day("2026-11-4"));
      await vi.runAllTimersAsync();
    });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Nothing archivedNov 4");
  });

  it("asks the Archived drawer to open on a pressed day, with the rows down to it", () => {
    render();
    press("2026-11-3");

    const state = useSidebarCollapsedSectionsStore.getState();
    expect(state.archivedOpenRequested).toBe(true);
    // Its own three, the one from the 7th and today's two.
    expect(state.archivedRevealDay).toEqual({ key: "2026-11-3", rowCount: 6 });
  });

  it("opens a closed sidebar for the pressed day", () => {
    render();
    expect(usePanelStore.getState().desktop.agentListOpen).toBe(false);
    press("2026-11-3");

    expect(usePanelStore.getState().desktop.agentListOpen).toBe(true);
  });

  it("does nothing when a day without archives is pressed", () => {
    render();
    press("2026-11-4");

    const state = useSidebarCollapsedSectionsStore.getState();
    expect(state.archivedOpenRequested).toBe(false);
    expect(state.archivedRevealDay).toBeNull();
    expect(usePanelStore.getState().desktop.agentListOpen).toBe(false);
  });

  it("starts on today under the chart on touch, and opens it on a press", () => {
    render({ compact: true });
    expect(caption()).toBe("2 archivedToday");

    press("2026-11-9");
    expect(useSidebarCollapsedSectionsStore.getState().archivedRevealDay).toEqual({
      key: "2026-11-9",
      rowCount: 2,
    });
    expect(usePanelStore.getState().mobilePanel.target).toBe("agent-list");
  });

  it("says the day under the chart on the first touch and opens it on the second", () => {
    render({ compact: true });

    press("2026-11-3");
    expect(caption()).toBe("3 archivedNov 3");
    expect(useSidebarCollapsedSectionsStore.getState().archivedOpenRequested).toBe(false);
    expect(usePanelStore.getState().mobilePanel.target).toBe("agent");

    press("2026-11-3");
    expect(useSidebarCollapsedSectionsStore.getState().archivedRevealDay).toEqual({
      key: "2026-11-3",
      rowCount: 6,
    });
    expect(usePanelStore.getState().mobilePanel.target).toBe("agent-list");
    expect(caption()).toBe("2 archivedToday");
  });

  it("moves to another day on a touch there", () => {
    render({ compact: true });
    press("2026-11-3");
    press("2026-11-7");

    expect(caption()).toBe("1 archivedNov 7");
    expect(useSidebarCollapsedSectionsStore.getState().archivedOpenRequested).toBe(false);
  });

  it("goes back to today when the chart shortens to after the touched day", () => {
    render({ compact: true, days: 182 });
    press("2026-6-2");
    expect(caption()).toBe("1 archivedJun 2");

    render({ compact: true, days: 90 });
    expect(caption()).toBe("2 archivedToday");
  });

  it("says a touched empty day has nothing and opens nothing for it", () => {
    render({ compact: true });
    press("2026-11-4");
    press("2026-11-4");

    expect(caption()).toBe("Nothing archivedNov 4");
    expect(useSidebarCollapsedSectionsStore.getState().archivedOpenRequested).toBe(false);
    expect(usePanelStore.getState().mobilePanel.target).toBe("agent");
  });

  it("shades cells across all six fixed-bucket opacity levels", () => {
    const repeat = (date: number, count: number) =>
      Array.from({ length: count }, () => at(11, date));
    const activity = buildArchiveActivity(
      [...repeat(3, 1), ...repeat(4, 4), ...repeat(5, 9), ...repeat(6, 16), ...repeat(7, 25)],
      at(11, 9),
      90,
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<ArchiveHeatMap activity={activity} />);
    });

    const opacityOf = (key: string) => {
      const fill = day(key).firstElementChild as HTMLElement | null;
      return Number(fill?.style.opacity);
    };

    expect(opacityOf("2026-11-2")).toBe(0.04);
    expect(opacityOf("2026-11-3")).toBe(0.11);
    expect(opacityOf("2026-11-4")).toBe(0.22);
    expect(opacityOf("2026-11-5")).toBe(0.38);
    expect(opacityOf("2026-11-6")).toBe(0.62);
    expect(opacityOf("2026-11-7")).toBe(0.95);
  });

  it("fades cell opacity via Animated.timing as days darken from an empty sheet", () => {
    const timingSpy = vi.spyOn(Animated, "timing");
    const empty = buildArchiveActivity([], at(11, 9), 182);
    const repeat = (date: number, count: number) =>
      Array.from({ length: count }, () => at(11, date));
    const darkened = buildArchiveActivity([...repeat(3, 16), ...repeat(7, 25)], at(11, 9), 182);

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<ArchiveHeatMap activity={empty} />);
    });

    const opacityOf = (key: string) => {
      const fill = day(key).firstElementChild as HTMLElement | null;
      return Number(fill?.style.opacity);
    };

    // Initial mount draws the empty sheet directly without running fade animations.
    expect(timingSpy).not.toHaveBeenCalled();
    expect(opacityOf("2026-11-3")).toBe(0.04);
    expect(opacityOf("2026-11-7")).toBe(0.04);

    act(() => {
      root?.render(<ArchiveHeatMap activity={darkened} />);
    });

    // Only the two darkened days animate to their new opacity levels.
    const targets = timingSpy.mock.calls.map(([, config]) => config.toValue);
    expect(targets).toEqual(expect.arrayContaining([0.62, 0.95]));
    expect(timingSpy).toHaveBeenCalledTimes(2);
    expect(opacityOf("2026-11-3")).toBe(0.62);
    expect(opacityOf("2026-11-7")).toBe(0.95);
    timingSpy.mockRestore();
  });

  it("animates sheet expansion horizontally and fades in newly revealed weeks", () => {
    const timingSpy = vi.spyOn(Animated, "timing");
    const empty = buildArchiveActivity([], at(11, 9), 182);
    const expanded = buildArchiveActivity([at(6, 2), at(6, 2), at(6, 2), at(6, 2)], at(11, 9), 182);
    expect(expanded.weeks.length).toBeGreaterThan(empty.weeks.length);

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<ArchiveHeatMap activity={empty} />);
    });

    const chart = () => document.querySelector<HTMLElement>('[data-testid="archive-heat-map"]');
    const initialMaxWidth = parseFloat(chart()?.style.maxWidth ?? "0");
    expect(initialMaxWidth).toBeGreaterThan(0);
    expect(timingSpy).not.toHaveBeenCalled();

    act(() => {
      root?.render(<ArchiveHeatMap activity={expanded} />);
    });

    const finalMaxWidth = parseFloat(chart()?.style.maxWidth ?? "0");
    expect(finalMaxWidth).toBeGreaterThan(initialMaxWidth);
    // Sheet maxWidth expanded via timing, and newly revealed cells faded in to their target shade.
    expect(
      timingSpy.mock.calls.some(
        ([, config]) => config.toValue === finalMaxWidth && config.useNativeDriver === false,
      ),
    ).toBe(true);
    expect(
      timingSpy.mock.calls.some(
        ([, config]) => config.toValue === 0.22 && config.useNativeDriver === true,
      ),
    ).toBe(true);
    const newFill = day("2026-6-2").firstElementChild as HTMLElement | null;
    expect(Number(newFill?.style.opacity)).toBe(0.22);

    // Shrinking back snaps immediately without animating width.
    timingSpy.mockClear();
    act(() => {
      root?.render(<ArchiveHeatMap activity={empty} />);
    });
    expect(parseFloat(chart()?.style.maxWidth ?? "0")).toBe(initialMaxWidth);
    expect(timingSpy.mock.calls.some(([, config]) => config.toValue === initialMaxWidth)).toBe(
      false,
    );
    timingSpy.mockRestore();
  });

  it("snaps width and shades immediately when reduced motion is enabled", () => {
    const timingSpy = vi.spyOn(Animated, "timing");
    layout.reduceMotion = true;
    const empty = buildArchiveActivity([], at(11, 9), 182);
    const expanded = buildArchiveActivity([at(6, 2), at(6, 2), at(6, 2), at(6, 2)], at(11, 9), 182);

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<ArchiveHeatMap activity={empty} />);
    });

    const chart = () => document.querySelector<HTMLElement>('[data-testid="archive-heat-map"]');
    const initialMaxWidth = parseFloat(chart()?.style.maxWidth ?? "0");

    act(() => {
      root?.render(<ArchiveHeatMap activity={expanded} />);
    });

    expect(timingSpy).not.toHaveBeenCalled();
    expect(parseFloat(chart()?.style.maxWidth ?? "0")).toBeGreaterThan(initialMaxWidth);
    const newFill = day("2026-6-2").firstElementChild as HTMLElement | null;
    expect(Number(newFill?.style.opacity)).toBe(0.22);
    timingSpy.mockRestore();
  });
});

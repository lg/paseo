/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, render } from "@testing-library/react";
import type { LayoutChangeEvent } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePanelStore } from "@/stores/panel-store";
import type { ComposerControlDensity } from "./layout";
import { useToolbarLayoutKey, useToolbarWidth } from "./use-toolbar-width";

interface Probe {
  onLayout: (event: LayoutChangeEvent) => void;
  density: ComposerControlDensity;
  holdingFoldAhead: boolean;
}

/** A toolbar that folds below 300 points, as the real one does from its controls' widths. */
function Toolbar({ probe }: { probe: { current: Probe | null } }) {
  const [density, setDensity] = React.useState<ComposerControlDensity>("full");
  const densityRef = React.useRef(density);
  const apply = React.useCallback((next: ComposerControlDensity) => {
    densityRef.current = next;
    setDensity(next);
  }, []);
  const resolve = React.useCallback(
    (width: number) => {
      const next: ComposerControlDensity = width < 300 ? "compact" : "full";
      apply(next);
      return next;
    },
    [apply],
  );
  const applyDenser = React.useCallback(
    (next: ComposerControlDensity) => {
      if (next !== "compact" || densityRef.current === "compact") return false;
      apply(next);
      return true;
    },
    [apply],
  );
  const { onLayout, holdingFoldAhead } = useToolbarWidth({
    layoutKey: useToolbarLayoutKey(),
    resolve,
    applyDenser,
  });
  probe.current = { onLayout, density, holdingFoldAhead };
  return null;
}

const probe: { current: Probe | null } = { current: null };
const read = () => probe.current as Probe;

function layout(width: number): LayoutChangeEvent {
  return { nativeEvent: { layout: { x: 0, y: 0, width, height: 40 } } } as LayoutChangeEvent;
}

function dockSidebar(docked: boolean) {
  act(() => {
    usePanelStore.setState((state) => ({ desktop: { ...state.desktop, agentListOpen: docked } }));
  });
}

beforeEach(() => {
  probe.current = null;
  vi.stubGlobal("React", React);
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("useToolbarWidth", () => {
  it("folds as the sidebar docks, ahead of the narrower layout, and spreads out only once measured", () => {
    dockSidebar(false);
    render(<Toolbar probe={probe} />);

    // The first time through, each layout's density is only known once it is measured.
    act(() => read().onLayout(layout(400)));
    dockSidebar(true);
    expect(read().density).toBe("full");
    act(() => read().onLayout(layout(200)));
    expect(read().density).toBe("compact");
    dockSidebar(false);
    expect(read().density).toBe("compact");
    act(() => read().onLayout(layout(400)));
    expect(read().density).toBe("full");

    // From then on docking folds at once, and a layout event still carrying the wide width
    // does not undo it.
    dockSidebar(true);
    expect(read().density).toBe("compact");
    expect(read().holdingFoldAhead).toBe(true);
    act(() => read().onLayout(layout(400)));
    expect(read().density).toBe("compact");
    act(() => read().onLayout(layout(200)));
    act(() => vi.advanceTimersByTime(300));
    expect(read().density).toBe("compact");
    expect(read().holdingFoldAhead).toBe(false);
  });

  it("goes back to the measured width when the narrower layout never comes", () => {
    dockSidebar(false);
    render(<Toolbar probe={probe} />);
    act(() => read().onLayout(layout(400)));
    dockSidebar(true);
    act(() => read().onLayout(layout(200)));
    act(() => vi.advanceTimersByTime(300));
    dockSidebar(false);
    act(() => read().onLayout(layout(400)));
    expect(read().density).toBe("full");

    dockSidebar(true);
    expect(read().density).toBe("compact");
    act(() => vi.advanceTimersByTime(300));
    expect(read().density).toBe("full");
  });
});

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { readMeasuredWidth } from "@/hooks/use-container-width";
import { usePanelStore } from "@/stores/panel-store";
import type { ComposerControlDensity } from "./layout";

// The density a composer toolbar settled on in each layout (the window's width and whether the
// sidebar is docked). The new width only reaches JS a few frames after the sidebar moves, and
// the pane's own compact flag a frame after that, so the controls would draw squeezed meanwhile.
const densityByLayout = new Map<string, ComposerControlDensity>();

/**
 * How long a toolbar that folded ahead of a narrower layout keeps that density. The layout and
 * the pane's compact flag both land well inside it; the measured width decides from then on.
 */
const FOLD_AHEAD_HOLD_MS = 250;

/** The layout a toolbar's density is remembered for. */
export function useToolbarLayoutKey(): string {
  const { width: windowWidth } = useWindowDimensions();
  const sidebarDocked = usePanelStore((state) => state.desktop.agentListOpen);
  return `${windowWidth}:${sidebarDocked}`;
}

/** The density a toolbar last settled on in this layout, for a new toolbar to start from. */
export function rememberedToolbarDensity(layoutKey: string): ComposerControlDensity | undefined {
  return densityByLayout.get(layoutKey);
}

/**
 * Measures the composer toolbar and remembers the density each layout settles on.
 *
 * When the sidebar docks, the toolbar takes the denser density it had beside the sidebar before,
 * ahead of the layout, and folds before it is squeezed. It never spreads out ahead of the
 * layout: unfolding into room that isn't there yet is the squeeze this avoids.
 */
export function useToolbarWidth(input: {
  layoutKey: string;
  /** Resolves and applies the density for a measured width, and returns it. */
  resolve: (width: number) => ComposerControlDensity;
  /** Applies a density if it is denser than the current one, and returns whether it did. */
  applyDenser: (density: ComposerControlDensity) => boolean;
}): {
  onLayout: (event: LayoutChangeEvent) => void;
  /** Whether the toolbar folded ahead of a narrower layout and is holding that density. */
  holdingFoldAhead: boolean;
} {
  const { layoutKey, resolve } = input;
  const layoutKeyRef = useRef(layoutKey);
  layoutKeyRef.current = layoutKey;
  const resolveRef = useRef(resolve);
  resolveRef.current = resolve;
  const applyDenserRef = useRef(input.applyDenser);
  applyDenserRef.current = input.applyDenser;
  const widthRef = useRef(0);
  const holdRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holdingFoldAhead, setHoldingFoldAhead] = useState(false);

  const settle = useCallback(() => {
    if (widthRef.current <= 0) return;
    densityByLayout.set(layoutKeyRef.current, resolveRef.current(widthRef.current));
  }, []);

  const endHold = useCallback(() => {
    if (holdRef.current === null) return;
    clearTimeout(holdRef.current);
    holdRef.current = null;
    setHoldingFoldAhead(false);
  }, []);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const width = readMeasuredWidth(event);
      if (width === null) return;
      widthRef.current = width;
      if (holdRef.current === null) settle();
    },
    [settle],
  );

  // The controls or the pane's compact flag changed, so the width in hand may resolve differently.
  useLayoutEffect(() => {
    if (holdRef.current === null) settle();
  }, [resolve, settle]);

  useLayoutEffect(() => {
    endHold();
    const remembered = densityByLayout.get(layoutKey);
    if (remembered === undefined || !applyDenserRef.current(remembered)) return;
    holdRef.current = setTimeout(() => {
      holdRef.current = null;
      setHoldingFoldAhead(false);
      settle();
    }, FOLD_AHEAD_HOLD_MS);
    setHoldingFoldAhead(true);
  }, [endHold, layoutKey, settle]);

  useEffect(() => endHold, [endHold]);

  return { onLayout, holdingFoldAhead };
}

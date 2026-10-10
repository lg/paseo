import { Component, type ReactNode } from "react";
import {
  isSidebarFlipRow,
  planSidebarRowFlip,
  RemovedRowMemory,
  sidebarFlipKey,
} from "@/components/sidebar/sidebar-row-flip";

export const SIDEBAR_ROWS_FLIP = true;

const MOVE_ANIMATION_ID = "sidebar-row-flip-move";
const TIMING: KeyframeAnimationOptions = { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" };

function findRows(): Map<string, HTMLElement> {
  const rows = new Map<string, HTMLElement>();
  for (const element of document.querySelectorAll<HTMLElement>('[data-testid^="sidebar-"]')) {
    const testID = element.dataset.testid;
    if (testID && isSidebarFlipRow(testID)) rows.set(sidebarFlipKey(testID), element);
  }
  return rows;
}

function measureTops(rows: Map<string, HTMLElement>): Map<string, number> {
  const tops = new Map<string, number>();
  for (const [key, element] of rows) tops.set(key, element.getBoundingClientRect().top);
  return tops;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface SidebarRowFlipperProps {
  /** Changing this (e.g. the grouping mode) swaps the whole list without animating. */
  resetKey: string;
  children: ReactNode;
}

/**
 * Animates sidebar rows from where they were to where they land whenever the list re-renders:
 * moved rows slide, new rows fade in. Tops are read right before React touches the DOM, so a row
 * already mid-animation starts its next slide from where it is drawn.
 */
export class SidebarRowFlipper extends Component<SidebarRowFlipperProps> {
  private readonly removedRows = new RemovedRowMemory();

  getSnapshotBeforeUpdate(previous: SidebarRowFlipperProps): Map<string, number> | null {
    if (previous.resetKey !== this.props.resetKey || prefersReducedMotion()) return null;
    return measureTops(findRows());
  }

  componentDidUpdate(
    _previous: SidebarRowFlipperProps,
    _state: unknown,
    before: Map<string, number> | null,
  ) {
    if (!before) return;
    const rows = findRows();
    for (const element of rows.values()) {
      for (const animation of element.getAnimations()) {
        if (animation.id === MOVE_ANIMATION_ID) animation.cancel();
      }
    }
    const now = performance.now();
    const after = measureTops(rows);
    const plan = planSidebarRowFlip(this.removedRows.withRemembered(before, now), after);
    this.removedRows.update(before, after, now);
    for (const { key, offsetY } of plan.moves) {
      rows
        .get(key)
        ?.animate([{ transform: `translateY(${offsetY}px)` }, { transform: "translateY(0)" }], {
          ...TIMING,
          id: MOVE_ANIMATION_ID,
        });
    }
    for (const key of plan.enters) {
      rows.get(key)?.animate([{ opacity: 0 }, { opacity: 1 }], TIMING);
    }
  }

  render() {
    return this.props.children;
  }
}

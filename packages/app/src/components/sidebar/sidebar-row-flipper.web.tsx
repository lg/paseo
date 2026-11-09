import { Component, type ReactNode } from "react";
import {
  isSidebarFlipRow,
  planSidebarRowFlip,
  RemovedRowMemory,
  sidebarFlipKey,
} from "@/components/sidebar/sidebar-row-flip";

/** An archived row slides from the list onto an open Archived stack, see `sidebarFlipKey`. */
export const SIDEBAR_ROWS_SLIDE_INTO_DRAWERS = true;

const MOVE_ANIMATION_ID = "sidebar-row-flip-move";
const TIMING: KeyframeAnimationOptions = { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/**
 * The rows on screen. Rows in a closed drawer are left out: they have no position, and a row that
 * leaves for one collapses in place instead of sliding.
 */
function findRows(): Map<string, HTMLElement> {
  const rows = new Map<string, HTMLElement>();
  for (const element of document.querySelectorAll<HTMLElement>('[data-testid^="sidebar-"]')) {
    const testID = element.dataset.testid;
    if (testID && isSidebarFlipRow(testID) && element.getClientRects().length > 0) {
      rows.set(sidebarFlipKey(testID), element);
    }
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
  children: ReactNode;
}

/**
 * Animates sidebar rows from where they were to where they land whenever the list re-renders:
 * moved rows slide, new rows fade in. Tops are read right before React touches the DOM, so a row
 * already mid-animation starts its next slide from where it is drawn.
 */
export class SidebarRowFlipper extends Component<SidebarRowFlipperProps> {
  private readonly removedRows = new RemovedRowMemory();

  getSnapshotBeforeUpdate(): Map<string, number> | null {
    if (prefersReducedMotion()) return null;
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

/** Web finds rows by testID, so the native row wrappers render nothing of their own. */
export function SidebarFlipRow({ children }: { flipKey: string; children: ReactNode }) {
  return children;
}

export function SidebarDrawerRows({ children }: { children: ReactNode }) {
  return children;
}

/** Native only: a drag's reorder on web goes through the same flip as any other change. */
export function skipNextSidebarRowFlip(): void {}

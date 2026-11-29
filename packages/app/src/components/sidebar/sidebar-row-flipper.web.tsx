import { Component, type ReactNode } from "react";
import {
  isSidebarDrawerSection,
  isSidebarFlipRow,
  planSidebarDrawerFlip,
  planSidebarRowFlip,
  RemovedRowMemory,
  type SidebarDrawerFlipMove,
  type SidebarDrawerRect,
  sidebarFlipKey,
} from "@/components/sidebar/sidebar-row-flip";

/** An archived row slides from the list onto an open Archived stack, see `sidebarFlipKey`. */
export const SIDEBAR_ROWS_SLIDE_INTO_DRAWERS = true;

const MOVE_ANIMATION_ID = "sidebar-row-flip-move";
const DRAWER_SLIDE_ANIMATION_ID = "sidebar-drawer-slide";
const DRAWER_SECTION_SELECTOR = '[data-testid="sidebar-drawers"] > [data-testid^="sidebar-"]';
const TIMING: KeyframeAnimationOptions = { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" };

interface FlipSnapshot {
  rows: Map<string, number>;
  drawers: Map<string, SidebarDrawerRect>;
}

/**
 * The rows on screen. Rows in a closed drawer are left out: they have no position, and a row that
 * leaves for one collapses in place instead of sliding. Drawer headers are left out too because
 * their enclosing drawer section slides them together with their opaque backgrounds.
 */
function findRows(): Map<string, HTMLElement> {
  const rows = new Map<string, HTMLElement>();
  for (const element of document.querySelectorAll<HTMLElement>('[data-testid^="sidebar-"]')) {
    const testID = element.dataset.testid;
    if (!testID || !isSidebarFlipRow(testID) || element.getClientRects().length === 0) continue;
    if (
      testID.startsWith("sidebar-status-group-") &&
      element.closest('[data-testid="sidebar-drawers"]') !== null
    ) {
      continue;
    }
    rows.set(sidebarFlipKey(testID), element);
  }
  return rows;
}

function findDrawers(): Map<string, HTMLElement> {
  const drawers = new Map<string, HTMLElement>();
  for (const element of document.querySelectorAll<HTMLElement>(DRAWER_SECTION_SELECTOR)) {
    const testID = element.dataset.testid;
    if (testID && isSidebarDrawerSection(testID) && element.getClientRects().length > 0) {
      drawers.set(testID, element);
    }
  }
  return drawers;
}

function measureTops(rows: ReadonlyMap<string, HTMLElement>): Map<string, number> {
  const tops = new Map<string, number>();
  for (const [key, element] of rows) tops.set(key, element.getBoundingClientRect().top);
  return tops;
}

function measureDrawers(
  drawers: ReadonlyMap<string, HTMLElement>,
  clippedDrawers: WeakSet<HTMLElement>,
): Map<string, SidebarDrawerRect> {
  const rects = new Map<string, SidebarDrawerRect>();
  for (const [key, section] of drawers) {
    // Reading the first child's top reflects active transforms whether the section itself or its
    // children are sliding.
    const header = section.firstElementChild ?? section;
    rects.set(key, {
      top: header.getBoundingClientRect().top,
      height: section.offsetHeight,
      clipping: clippedDrawers.has(section),
    });
  }
  return rects;
}

function hasDrawerToggleSlide(section: HTMLElement): boolean {
  return section
    .getAnimations({ subtree: true })
    .some((animation) => animation.id === DRAWER_SLIDE_ANIMATION_ID);
}

function cancelRowMoves(rows: ReadonlyMap<string, HTMLElement>): void {
  for (const element of rows.values()) {
    for (const animation of element.getAnimations()) {
      if (animation.id === MOVE_ANIMATION_ID) animation.cancel();
    }
  }
}

function findEnclosingDrawerMove(
  element: HTMLElement,
  drawerMoveByElement: ReadonlyMap<HTMLElement, SidebarDrawerFlipMove>,
): SidebarDrawerFlipMove | undefined {
  const drawer = element.closest<HTMLElement>(DRAWER_SECTION_SELECTOR);
  return drawer ? drawerMoveByElement.get(drawer) : undefined;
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
  private readonly clippedDrawers = new WeakSet<HTMLElement>();

  getSnapshotBeforeUpdate(): FlipSnapshot | null {
    if (prefersReducedMotion()) return null;
    return {
      rows: measureTops(findRows()),
      drawers: measureDrawers(findDrawers(), this.clippedDrawers),
    };
  }

  componentDidUpdate(
    _previous: SidebarRowFlipperProps,
    _state: unknown,
    before: FlipSnapshot | null,
  ) {
    if (!before) return;
    const rows = findRows();
    const drawers = findDrawers();
    cancelRowMoves(rows);
    for (const section of drawers.values()) {
      this.cancelDrawerMove(section);
    }

    const hadContentBefore = before.rows.size > 0 || before.drawers.size > 0;
    const drawerMoveByElement = this.applyDrawerFlips(before.drawers, drawers, hadContentBefore);
    this.applyRowFlips(before.rows, rows, drawerMoveByElement);
  }

  private applyDrawerFlips(
    beforeDrawers: ReadonlyMap<string, SidebarDrawerRect>,
    drawers: ReadonlyMap<string, HTMLElement>,
    hadContentBefore: boolean,
  ): Map<HTMLElement, SidebarDrawerFlipMove> {
    const afterDrawers = measureDrawers(drawers, this.clippedDrawers);
    const drawerMoves = planSidebarDrawerFlip(beforeDrawers, afterDrawers, hadContentBefore);
    const drawerMoveByElement = new Map<HTMLElement, SidebarDrawerFlipMove>();
    for (const move of drawerMoves) {
      const section = drawers.get(move.key);
      if (!section || hasDrawerToggleSlide(section)) continue;
      drawerMoveByElement.set(section, move);
      this.animateDrawerMove(section, move);
    }
    return drawerMoveByElement;
  }

  private applyRowFlips(
    beforeRows: ReadonlyMap<string, number>,
    rows: ReadonlyMap<string, HTMLElement>,
    drawerMoveByElement: ReadonlyMap<HTMLElement, SidebarDrawerFlipMove>,
  ): void {
    const now = performance.now();
    const afterRows = measureTops(rows);
    const plan = planSidebarRowFlip(this.removedRows.withRemembered(beforeRows, now), afterRows);
    this.removedRows.update(beforeRows, afterRows, now);
    for (const { key, offsetY } of plan.moves) {
      const element = rows.get(key);
      if (!element) continue;
      const drawerMove = findEnclosingDrawerMove(element, drawerMoveByElement);
      const adjustedOffsetY = offsetY - (drawerMove?.offsetY ?? 0);
      if (Math.abs(adjustedOffsetY) < 1) continue;
      element.animate(
        [{ transform: `translateY(${adjustedOffsetY}px)` }, { transform: "translateY(0)" }],
        { ...TIMING, id: MOVE_ANIMATION_ID },
      );
    }
    for (const key of plan.enters) {
      const element = rows.get(key);
      if (!element) continue;
      if (findEnclosingDrawerMove(element, drawerMoveByElement)?.clipChildren) continue;
      element.animate([{ opacity: 0 }, { opacity: 1 }], TIMING);
    }
  }

  private cancelDrawerMove(section: HTMLElement): void {
    for (const target of [section, ...section.children]) {
      for (const animation of target.getAnimations()) {
        if (animation.id === MOVE_ANIMATION_ID) animation.cancel();
      }
    }
    if (this.clippedDrawers.delete(section)) {
      section.style.overflow = "";
    }
  }

  private animateDrawerMove(section: HTMLElement, move: SidebarDrawerFlipMove): void {
    const keyframes = [
      { transform: `translateY(${move.offsetY}px)` },
      { transform: "translateY(0)" },
    ];
    if (!move.clipChildren) {
      section.animate(keyframes, { ...TIMING, id: MOVE_ANIMATION_ID });
      return;
    }
    section.style.overflow = "hidden";
    this.clippedDrawers.add(section);
    const animations = [...section.children].map((child) =>
      child.animate(keyframes, { ...TIMING, id: MOVE_ANIMATION_ID }),
    );
    const last = animations[animations.length - 1];
    if (last) {
      last.onfinish = () => {
        if (this.clippedDrawers.delete(section)) {
          section.style.overflow = "";
        }
      };
    } else if (this.clippedDrawers.delete(section)) {
      section.style.overflow = "";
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

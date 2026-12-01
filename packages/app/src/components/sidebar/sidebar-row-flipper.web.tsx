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
const CROSS_DRAWER_TIMING: KeyframeAnimationOptions = {
  duration: 320,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};

interface SidebarRowRect {
  left: number;
  top: number;
  width: number;
  height: number;
  inDrawer: boolean;
}

interface ActiveRowFlight {
  ghost: HTMLElement;
  target: HTMLElement;
  animation: Animation;
  cleanup: () => void;
  sourceInDrawer: boolean;
}

interface FlipSnapshot {
  rows: Map<string, SidebarRowRect>;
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

function measureRowRects(rows: ReadonlyMap<string, HTMLElement>): Map<string, SidebarRowRect> {
  const rects = new Map<string, SidebarRowRect>();
  for (const [key, element] of rows) {
    const rect = element.getBoundingClientRect();
    rects.set(key, {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      inDrawer: element.closest(DRAWER_SECTION_SELECTOR) !== null,
    });
  }
  return rects;
}

function rowTops(rects: ReadonlyMap<string, SidebarRowRect>): Map<string, number> {
  const tops = new Map<string, number>();
  for (const [key, rect] of rects) tops.set(key, rect.top);
  return tops;
}

function stripTestIds(root: HTMLElement): void {
  root.removeAttribute("data-testid");
  for (const descendant of root.querySelectorAll("[data-testid]")) {
    descendant.removeAttribute("data-testid");
  }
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
  private readonly removedRows = new RemovedRowMemory<SidebarRowRect>();
  private readonly clippedDrawers = new WeakSet<HTMLElement>();
  private readonly activeFlights = new Map<string, ActiveRowFlight>();

  getSnapshotBeforeUpdate(): FlipSnapshot | null {
    if (prefersReducedMotion()) return null;
    const rows = measureRowRects(findRows());
    for (const [key, flight] of this.activeFlights) {
      const rect = flight.ghost.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        rows.set(key, {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          inDrawer: flight.sourceInDrawer,
        });
      }
    }
    return {
      rows,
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
    this.cancelAllFlights();
    cancelRowMoves(rows);
    for (const section of drawers.values()) {
      this.cancelDrawerMove(section);
    }

    const afterRowRects = measureRowRects(rows);
    const hadContentBefore = before.rows.size > 0 || before.drawers.size > 0;
    const drawerMoveByElement = this.applyDrawerFlips(before.drawers, drawers, hadContentBefore);
    this.applyRowFlips(before.rows, afterRowRects, rows, drawerMoveByElement);
  }

  componentWillUnmount(): void {
    this.cancelAllFlights();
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
    beforeRows: ReadonlyMap<string, SidebarRowRect>,
    afterRows: ReadonlyMap<string, SidebarRowRect>,
    rows: ReadonlyMap<string, HTMLElement>,
    drawerMoveByElement: ReadonlyMap<HTMLElement, SidebarDrawerFlipMove>,
  ): void {
    const now = performance.now();
    const effectiveBefore = this.removedRows.withRemembered(beforeRows, now);
    const plan = planSidebarRowFlip(rowTops(effectiveBefore), rowTops(afterRows));
    this.removedRows.update(beforeRows, afterRows, now);
    for (const { key, offsetY } of plan.moves) {
      const element = rows.get(key);
      if (!element) continue;
      const beforeRect = effectiveBefore.get(key);
      const afterRect = afterRows.get(key);
      if (beforeRect && afterRect && beforeRect.inDrawer !== afterRect.inDrawer) {
        this.startCrossDrawerFlight(key, element, beforeRect, afterRect);
        continue;
      }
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

  /**
   * Glides a row between the main workspace list and a bottom drawer (such as Done -> Archived
   * or Archived -> Done) via a fixed overlay clone so scroll views and clipped drawer sections
   * cannot mask the row while it travels across the sidebar.
   */
  private startCrossDrawerFlight(
    key: string,
    element: HTMLElement,
    beforeRect: SidebarRowRect,
    afterRect: SidebarRowRect,
  ): void {
    if (typeof element.animate !== "function" || !document.body) return;
    const ghost = element.cloneNode(true) as HTMLElement;
    stripTestIds(ghost);
    ghost.setAttribute("aria-hidden", "true");
    ghost.dataset.sidebarFlipGhost = key;

    const computed = window.getComputedStyle(element);
    ghost.style.position = "fixed";
    ghost.style.left = `${afterRect.left}px`;
    ghost.style.top = `${afterRect.top}px`;
    ghost.style.width = `${afterRect.width}px`;
    ghost.style.height = `${afterRect.height}px`;
    ghost.style.margin = "0";
    ghost.style.pointerEvents = "none";
    ghost.style.zIndex = "9999";
    ghost.style.boxSizing = "border-box";
    ghost.style.fontFamily = computed.fontFamily;
    ghost.style.willChange = "transform, box-shadow";
    if (
      computed.backgroundColor === "rgba(0, 0, 0, 0)" ||
      computed.backgroundColor === "transparent"
    ) {
      const surface = element.closest<HTMLElement>(DRAWER_SECTION_SELECTOR)?.firstElementChild;
      const fallbackBg = surface ? window.getComputedStyle(surface).backgroundColor : "";
      if (fallbackBg && fallbackBg !== "rgba(0, 0, 0, 0)" && fallbackBg !== "transparent") {
        ghost.style.backgroundColor = fallbackBg;
      }
    }

    element.style.visibility = "hidden";
    document.body.appendChild(ghost);

    const deltaX = beforeRect.left - afterRect.left;
    const deltaY = beforeRect.top - afterRect.top;
    const animation = ghost.animate(
      [
        {
          transform: `translate3d(${deltaX}px, ${deltaY}px, 0)`,
          boxShadow: "0 4px 14px rgba(0, 0, 0, 0.08)",
        },
        {
          transform: "translate3d(0, 0, 0)",
          boxShadow: "0 0 0 rgba(0, 0, 0, 0)",
        },
      ],
      { ...CROSS_DRAWER_TIMING, id: MOVE_ANIMATION_ID },
    );

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (this.activeFlights.get(key) === flight) {
        this.activeFlights.delete(key);
      }
      animation.removeEventListener("finish", cleanup);
      animation.removeEventListener("cancel", cleanup);
      element.style.visibility = "";
      ghost.remove();
    };
    const flight: ActiveRowFlight = {
      ghost,
      target: element,
      animation,
      cleanup,
      sourceInDrawer: beforeRect.inDrawer,
    };
    this.activeFlights.set(key, flight);
    animation.addEventListener("finish", cleanup, { once: true });
    animation.addEventListener("cancel", cleanup, { once: true });
  }

  private cancelAllFlights(): void {
    for (const [key, flight] of this.activeFlights) {
      this.activeFlights.delete(key);
      flight.animation.removeEventListener("finish", flight.cleanup);
      flight.animation.removeEventListener("cancel", flight.cleanup);
      flight.animation.cancel();
      flight.target.style.visibility = "";
      flight.ghost.remove();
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

import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import type { View } from "react-native";

const SLIDE_ANIMATION_ID = "sidebar-drawer-slide";
const NO_TASKS_SLIDE_ANIMATION_ID = "sidebar-no-tasks-slide";
const NO_TASKS_CONTENT_SELECTOR = '[data-testid="sidebar-no-tasks-content"]';
/** Matches the row flipper's slide. */
const TIMING: KeyframeAnimationOptions = { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/**
 * Slides a sidebar drawer (Working, Scheduled, Archived) open and closed like a drawer. Collapsed,
 * its header sits at the bottom of the sidebar. Expanding renders the open group, header at the top, then slides
 * its contents up from where the header was. Collapsing slides them down until only the header
 * shows, then collapses it, so the rows leave with the header instead of vanishing first.
 *
 * The group clips its contents while they slide, so the rows come out of its bottom edge rather than
 * passing over the drawer below it. The drawers above it are pinned to it, so they slide by the same
 * amount instead of jumping when the layout changes.
 *
 * Only one exclusive drawer (Scheduled, Archived) is open at a time. Opening one while the other is
 * open closes the other first, then opens this one, so each moves like a drawer instead of the open
 * one snapping shut. Working isn't exclusive and stays as it is.
 *
 * The toggle stays out of the sidebar row flipper's re-renders, so this is the only animation.
 */
export function useSidebarDrawerSlide(input: {
  expanded: boolean;
  onToggle: () => void;
  exclusive: boolean;
}): {
  sectionRef: RefObject<View | null>;
  toggle: () => void;
} {
  const { expanded, onToggle, exclusive } = input;
  const sectionRef = useRef<View>(null);
  const topsBeforeExpand = useRef<{ header: number; above: Map<HTMLElement, number> } | null>(null);
  const drawersHeightBeforeCollapse = useRef<number | null>(null);
  const aboveSlides = useRef<Animation[]>([]);
  // Runs once this drawer's collapse is laid out, so the next one measures the closed layout.
  const afterCollapse = useRef<(() => void) | null>(null);

  const cancelAll = useCallback((section: HTMLElement) => {
    cancelSlide(section);
    for (const slide of aboveSlides.current) slide.cancel();
    aboveSlides.current = [];
  }, []);

  const collapse = useCallback(
    (section: HTMLElement) => {
      // The open group grows up from the bottom of the sidebar, so collapsing drops the header by
      // the group's height less its own and the selected row's, which Working keeps collapsed.
      const selectedRow = section.querySelector<HTMLElement>('[aria-selected="true"]');
      const distance =
        section.offsetHeight - getHeader(section).offsetHeight - (selectedRow?.offsetHeight ?? 0);
      const keyframes = [
        { transform: "translateY(0)" },
        { transform: `translateY(${distance}px)` },
      ];
      const slide = slideContents(section, keyframes, "forwards");
      aboveSlides.current = drawersAbove(section).map((drawer) =>
        drawer.animate(keyframes, { ...TIMING, fill: "forwards" }),
      );
      const noTasksDelta = computeNoTasksCollapseDelta(section, distance);
      const noTasksContent = findNoTasksContent(section);
      drawersHeightBeforeCollapse.current = section.parentElement?.offsetHeight ?? null;
      if (noTasksContent && noTasksDelta >= 1) {
        const currentY = currentTranslateY(noTasksContent);
        cancelNoTasksSlide(noTasksContent);
        noTasksContent.animate(
          [
            { transform: `translateY(${currentY}px)` },
            { transform: `translateY(${currentY + noTasksDelta}px)` },
          ],
          { ...TIMING, id: NO_TASKS_SLIDE_ANIMATION_ID, fill: "forwards" },
        );
      }
      slide.onfinish = onToggle;
    },
    [onToggle],
  );

  const expand = useCallback(
    (section: HTMLElement) => {
      topsBeforeExpand.current = {
        header: getHeader(section).getBoundingClientRect().top,
        above: new Map(
          drawersAbove(section).map((drawer) => [drawer, drawer.getBoundingClientRect().top]),
        ),
      };
      onToggle();
    },
    [onToggle],
  );

  useLayoutEffect(() => {
    const section = getAnimatableSection(sectionRef);
    if (!section) return;
    // A finished collapse holds the group down until the collapsed layout replaces it, here.
    cancelAll(section);
    if (exclusive && expanded) {
      openDrawers.set(section, (after) => {
        afterCollapse.current = after;
        collapse(section);
      });
    } else if (exclusive) {
      openDrawers.delete(section);
      const after = afterCollapse.current;
      afterCollapse.current = null;
      after?.();
    }
    const before = topsBeforeExpand.current;
    topsBeforeExpand.current = null;
    const heightBeforeCollapse = drawersHeightBeforeCollapse.current;
    drawersHeightBeforeCollapse.current = null;
    if (!expanded || before === null) {
      // If a collapse finished without changing the drawers' total height, `drawersHeight` won't
      // update, so clear any held empty-state transform now. Otherwise `useSidebarNoTasksSlide`
      // hands off from the held transform when `drawersHeight` commits.
      if (
        !expanded &&
        heightBeforeCollapse !== null &&
        section.parentElement?.offsetHeight === heightBeforeCollapse
      ) {
        const noTasksContent = findNoTasksContent(section);
        if (noTasksContent) cancelFinishedNoTasksSlide(noTasksContent);
      }
      return;
    }
    const offsetY = before.header - getHeader(section).getBoundingClientRect().top;
    if (Math.abs(offsetY) >= 1) {
      const slide = slideContents(section, [
        { transform: `translateY(${offsetY}px)` },
        { transform: "translateY(0)" },
      ]);
      slide.onfinish = () => cancelSlide(section);
    }
    for (const [drawer, top] of before.above) {
      const drawerOffsetY = top - drawer.getBoundingClientRect().top;
      if (Math.abs(drawerOffsetY) < 1) continue;
      aboveSlides.current.push(
        drawer.animate(
          [{ transform: `translateY(${drawerOffsetY}px)` }, { transform: "translateY(0)" }],
          TIMING,
        ),
      );
    }
    // Switching between two exclusive drawers of identical height leaves `drawersHeight`
    // unchanged, so release any held collapse transform on the empty state here. If height did
    // change, `useSidebarNoTasksSlide` reads this transform before paint and takes over.
    const noTasksContent = findNoTasksContent(section);
    if (noTasksContent) {
      const currentY = currentTranslateY(noTasksContent);
      if (Math.abs(currentY) >= 1) {
        cancelNoTasksSlide(noTasksContent);
        const noTasksSlide = noTasksContent.animate(
          [{ transform: `translateY(${currentY}px)` }, { transform: "translateY(0)" }],
          { ...TIMING, id: NO_TASKS_SLIDE_ANIMATION_ID },
        );
        noTasksSlide.onfinish = () => cancelNoTasksSlide(noTasksContent);
      }
    }
  }, [cancelAll, collapse, exclusive, expanded]);

  useLayoutEffect(() => {
    const section = getAnimatableSection(sectionRef);
    return () => {
      if (section) openDrawers.delete(section);
    };
  }, []);

  const toggle = useCallback(() => {
    const section = getAnimatableSection(sectionRef);
    if (!section || prefersReducedMotion()) {
      onToggle();
      return;
    }
    if (isSliding(section)) return;
    if (expanded) {
      collapse(section);
      return;
    }
    const closeOther = exclusive
      ? [...openDrawers].find(([drawer]) => drawer !== section)?.[1]
      : undefined;
    if (closeOther) closeOther(() => expand(section));
    else expand(section);
  }, [collapse, exclusive, expand, expanded, onToggle]);

  return { sectionRef, toggle };
}

/**
 * Slides "Nothing left to do" smoothly in lockstep with the bottom drawers as their height changes,
 * rather than snapping when the list's bottom padding updates.
 */
export function useSidebarNoTasksSlide(
  contentRef: RefObject<View | null>,
  drawersHeight: number,
): boolean {
  const prevRef = useRef<{
    layoutTop: number;
    viewportHeight: number;
    drawersHeight: number;
    element: HTMLElement;
  } | null>(null);

  useLayoutEffect(() => {
    const content = contentRef.current as unknown as HTMLElement | null;
    if (!content || typeof content.animate !== "function") {
      prevRef.current = null;
      return;
    }

    const scrollView = content.closest<HTMLElement>('[data-testid="sidebar-status-list-scroll"]');
    const viewportHeight = scrollView?.clientHeight ?? 0;
    const prev = prevRef.current;

    // Read any active or held transform before cancelling so collapse handoffs and interrupted
    // slides continue from their current visual position without jumping.
    const currentY = currentTranslateY(content);
    cancelNoTasksSlide(content);
    const layoutTop = content.getBoundingClientRect().top;

    prevRef.current = { layoutTop, viewportHeight, drawersHeight, element: content };

    if (
      !prev ||
      prev.element !== content ||
      prev.drawersHeight === 0 ||
      drawersHeight === 0 ||
      prefersReducedMotion() ||
      Math.abs(viewportHeight - prev.viewportHeight) >= 1
    ) {
      return;
    }

    const offsetY = prev.layoutTop + currentY - layoutTop;
    if (Math.abs(offsetY) < 1) return;

    const slide = content.animate(
      [{ transform: `translateY(${offsetY}px)` }, { transform: "translateY(0)" }],
      { ...TIMING, id: NO_TASKS_SLIDE_ANIMATION_ID },
    );
    slide.onfinish = () => cancelNoTasksSlide(content);
  }, [contentRef, drawersHeight]);

  return false;
}

/**
 * How far "Nothing left to do" moves down while `section` collapses by `distance`. If another open
 * drawer is scrolling, it absorbs freed stack height before the stack itself shrinks.
 */
export function computeNoTasksCollapseDelta(section: HTMLElement, distance: number): number {
  if (distance <= 0) return 0;
  const drawers = section.parentElement;
  if (!drawers) return 0;
  let siblingOverflow = 0;
  for (const child of drawers.children) {
    if (child === section || !(child instanceof HTMLElement)) continue;
    const rowsScroll = child.querySelector<HTMLElement>('[data-testid$="-rows-scroll"]');
    if (rowsScroll && rowsScroll.clientHeight > 0) {
      siblingOverflow += Math.max(0, rowsScroll.scrollHeight - rowsScroll.clientHeight);
    }
  }
  return Math.max(0, distance - siblingOverflow) / 2;
}

function findNoTasksContent(section: HTMLElement): HTMLElement | null {
  const container = section.parentElement?.parentElement;
  const content = container?.querySelector<HTMLElement>(NO_TASKS_CONTENT_SELECTOR) ?? null;
  return content && typeof content.animate === "function" ? content : null;
}

function currentTranslateY(element: HTMLElement): number {
  const transform = window.getComputedStyle(element).transform;
  if (!transform || transform === "none") return 0;
  if (typeof DOMMatrixReadOnly === "function") {
    return new DOMMatrixReadOnly(transform).m42;
  }
  const match = /matrix\([^,]+,[^,]+,[^,]+,[^,]+,[^,]+,\s*([^)]+)\)/.exec(transform);
  return match ? Number.parseFloat(match[1] ?? "0") || 0 : 0;
}

function cancelNoTasksSlide(element: HTMLElement): void {
  if (typeof element.getAnimations !== "function") return;
  for (const animation of element.getAnimations()) {
    if (animation.id === NO_TASKS_SLIDE_ANIMATION_ID) animation.cancel();
  }
}

function cancelFinishedNoTasksSlide(element: HTMLElement): void {
  if (typeof element.getAnimations !== "function") return;
  for (const animation of element.getAnimations()) {
    if (animation.id === NO_TASKS_SLIDE_ANIMATION_ID && animation.playState === "finished") {
      animation.cancel();
    }
  }
}

/** Each open exclusive drawer's close, which runs `after` once it has closed. At most one is open. */
const openDrawers = new Map<HTMLElement, (after: () => void) => void>();

/** The drawers stacked above this one, which move with its top edge. */
function drawersAbove(section: HTMLElement): HTMLElement[] {
  const drawers: HTMLElement[] = [];
  for (let node = section.previousElementSibling; node; node = node.previousElementSibling) {
    if (node instanceof HTMLElement) drawers.push(node);
  }
  return drawers;
}

function getAnimatableSection(ref: RefObject<View | null>): HTMLElement | null {
  const section = ref.current as unknown as HTMLElement | null;
  // jsdom has no Web Animations.
  return section && typeof section.animate === "function" ? section : null;
}

function getHeader(section: HTMLElement): HTMLElement {
  return (section.firstElementChild as HTMLElement | null) ?? section;
}

/** Moves the header and the rows together inside the group, which clips them. */
function slideContents(section: HTMLElement, keyframes: Keyframe[], fill?: FillMode): Animation {
  section.style.overflow = "hidden";
  const animations = [...section.children].map((child) =>
    child.animate(keyframes, { ...TIMING, id: SLIDE_ANIMATION_ID, fill }),
  );
  return animations[animations.length - 1];
}

function slides(section: HTMLElement): Animation[] {
  return section
    .getAnimations({ subtree: true })
    .filter((animation) => animation.id === SLIDE_ANIMATION_ID);
}

function cancelSlide(section: HTMLElement): void {
  for (const animation of slides(section)) animation.cancel();
  section.style.overflow = "";
}

function isSliding(section: HTMLElement): boolean {
  return slides(section).some((animation) => animation.playState === "running");
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

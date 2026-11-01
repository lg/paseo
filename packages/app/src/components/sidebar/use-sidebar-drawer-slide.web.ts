import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import type { View } from "react-native";

const SLIDE_ANIMATION_ID = "sidebar-drawer-slide";
/** Matches the row flipper's slide. */
const TIMING: KeyframeAnimationOptions = { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/**
 * Slides a sidebar drawer (Scheduled, Archived) open and closed like a drawer. Collapsed, its header
 * sits at the bottom of the sidebar. Expanding renders the open group, header at the top, then slides
 * its contents up from where the header was. Collapsing slides them down until only the header
 * shows, then collapses it, so the rows leave with the header instead of vanishing first.
 *
 * The group clips its contents while they slide, so the rows come out of its bottom edge rather than
 * passing over the drawer below it. The drawers above it are pinned to it, so they slide by the same
 * amount instead of jumping when the layout changes.
 *
 * Only one drawer is open at a time. Opening one while another is open closes the other first, then
 * opens this one, so each moves like a drawer instead of the open one snapping shut.
 *
 * The toggle stays out of the sidebar row flipper's re-renders, so this is the only animation.
 */
export function useSidebarDrawerSlide(input: { expanded: boolean; onToggle: () => void }): {
  sectionRef: RefObject<View | null>;
  toggle: () => void;
} {
  const { expanded, onToggle } = input;
  const sectionRef = useRef<View>(null);
  const topsBeforeExpand = useRef<{ header: number; above: Map<HTMLElement, number> } | null>(null);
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
      // With room to spare the open group grows up from the bottom of the sidebar, so collapsing
      // drops the header by the group's height less its own. A full sidebar leaves it in place.
      if (scrollContainerOverflows(section)) {
        onToggle();
        return;
      }
      const distance = section.offsetHeight - getHeader(section).offsetHeight;
      const keyframes = [
        { transform: "translateY(0)" },
        { transform: `translateY(${distance}px)` },
      ];
      const slide = slideContents(section, keyframes, "forwards");
      aboveSlides.current = drawersAbove(section).map((drawer) =>
        drawer.animate(keyframes, { ...TIMING, fill: "forwards" }),
      );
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
    if (expanded) {
      openDrawers.set(section, (after) => {
        afterCollapse.current = after;
        collapse(section);
      });
    } else {
      openDrawers.delete(section);
      const after = afterCollapse.current;
      afterCollapse.current = null;
      after?.();
    }
    const before = topsBeforeExpand.current;
    topsBeforeExpand.current = null;
    if (!expanded || before === null) return;
    // Measured rather than derived, since a full sidebar leaves the header where it was.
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
  }, [cancelAll, collapse, expanded]);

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
    const closeOther = [...openDrawers].find(([drawer]) => drawer !== section)?.[1];
    if (closeOther) closeOther(() => expand(section));
    else expand(section);
  }, [collapse, expand, expanded, onToggle]);

  return { sectionRef, toggle };
}

/** Each open drawer's close, which runs `after` once it has closed. At most one is open. */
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

function scrollContainerOverflows(section: HTMLElement): boolean {
  for (let node = section.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") {
      return node.scrollHeight > node.clientHeight + 1;
    }
  }
  return false;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

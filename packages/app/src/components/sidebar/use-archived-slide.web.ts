import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import type { View } from "react-native";

const SLIDE_ANIMATION_ID = "sidebar-archived-slide";
/** Matches the row flipper's slide. */
const TIMING: KeyframeAnimationOptions = { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/**
 * Slides the Archived group open and closed as one piece, like a drawer. Collapsed, its header sits
 * at the bottom of the sidebar. Expanding renders the open group, header at the top, then slides it
 * up from where the header was. Collapsing slides it down until only the header shows, then
 * collapses it, so the rows leave with the header instead of vanishing first.
 *
 * The toggle stays out of the sidebar row flipper's re-renders, so this is the only animation.
 */
export function useArchivedSlide(input: { expanded: boolean; onToggle: () => void }): {
  sectionRef: RefObject<View | null>;
  toggle: () => void;
} {
  const { expanded, onToggle } = input;
  const sectionRef = useRef<View>(null);
  const headerTopBeforeExpand = useRef<number | null>(null);

  useLayoutEffect(() => {
    const section = getAnimatableSection(sectionRef);
    if (!section) return;
    // A finished collapse holds the group down until the collapsed layout replaces it, here.
    cancelSlide(section);
    const before = headerTopBeforeExpand.current;
    headerTopBeforeExpand.current = null;
    if (!expanded || before === null) return;
    // Measured rather than derived, since a full sidebar leaves the header where it was.
    const offsetY = before - getHeader(section).getBoundingClientRect().top;
    if (Math.abs(offsetY) < 1) return;
    section.animate([{ transform: `translateY(${offsetY}px)` }, { transform: "translateY(0)" }], {
      ...TIMING,
      id: SLIDE_ANIMATION_ID,
    });
  }, [expanded]);

  const toggle = useCallback(() => {
    const section = getAnimatableSection(sectionRef);
    if (!section || prefersReducedMotion()) {
      onToggle();
      return;
    }
    if (isSliding(section)) return;
    if (!expanded) {
      headerTopBeforeExpand.current = getHeader(section).getBoundingClientRect().top;
      onToggle();
      return;
    }
    // With room to spare the open group fills to the bottom of the sidebar, so collapsing drops the
    // header by the group's height less its own. A full sidebar leaves the header in place.
    if (scrollContainerOverflows(section)) {
      onToggle();
      return;
    }
    const distance = section.offsetHeight - getHeader(section).offsetHeight;
    const slide = section.animate(
      [{ transform: "translateY(0)" }, { transform: `translateY(${distance}px)` }],
      { ...TIMING, id: SLIDE_ANIMATION_ID, fill: "forwards" },
    );
    slide.onfinish = onToggle;
  }, [expanded, onToggle]);

  return { sectionRef, toggle };
}

function getAnimatableSection(ref: RefObject<View | null>): HTMLElement | null {
  const section = ref.current as unknown as HTMLElement | null;
  // jsdom has no Web Animations.
  return section && typeof section.animate === "function" ? section : null;
}

function getHeader(section: HTMLElement): HTMLElement {
  return (section.firstElementChild as HTMLElement | null) ?? section;
}

function slides(section: HTMLElement): Animation[] {
  return section.getAnimations().filter((animation) => animation.id === SLIDE_ANIMATION_ID);
}

function cancelSlide(section: HTMLElement): void {
  for (const animation of slides(section)) animation.cancel();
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

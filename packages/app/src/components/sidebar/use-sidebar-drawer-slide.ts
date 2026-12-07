import { type RefObject, useEffect, useRef, useState } from "react";
import type { View } from "react-native";

/** A drawer's open and close slide is web-only, see `use-sidebar-drawer-slide.web.ts`. */
export function useSidebarDrawerSlide(input: {
  expanded: boolean;
  onToggle: () => void;
  exclusive: boolean;
}): {
  sectionRef: RefObject<View | null>;
  toggle: () => void;
} {
  const sectionRef = useRef<View>(null);
  return { sectionRef, toggle: input.onToggle };
}

/**
 * Enables the native Reanimated layout transition on "Nothing left to do" after the drawers'
 * initial height has been measured, so initial mount snaps and subsequent drawer toggles slide.
 */
export function useSidebarNoTasksSlide(
  _contentRef: RefObject<View | null>,
  drawersHeight: number,
): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (drawersHeight > 0) setReady(true);
  }, [drawersHeight]);
  return ready;
}

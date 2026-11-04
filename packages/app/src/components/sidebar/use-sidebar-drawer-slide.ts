import { type RefObject, useRef } from "react";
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

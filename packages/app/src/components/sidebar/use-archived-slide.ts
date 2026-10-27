import { type RefObject, useRef } from "react";
import type { View } from "react-native";

/** The Archived group's open and close slide is web-only, see `use-archived-slide.web.ts`. */
export function useArchivedSlide(input: { expanded: boolean; onToggle: () => void }): {
  sectionRef: RefObject<View | null>;
  toggle: () => void;
} {
  const sectionRef = useRef<View>(null);
  return { sectionRef, toggle: input.onToggle };
}

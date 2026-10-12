import { useCallback, useLayoutEffect, useRef, type RefCallback } from "react";
import type { View as NativeView } from "react-native";

const SHARED_TIMELINE_START_MS = 0;

/**
 * Runs a Web Animation on the ref'd element, pinned to one absolute document-timeline epoch so every
 * instance stays in phase however late it mounts or resumes. Opacity and transform keyframes run on
 * the compositor, with no JS per frame. Pass `active: false` for elements in a `display: none`
 * retained panel: Chromium has no layer for them and would tick the animation on the main thread
 * every frame for nothing.
 */
export function useSharedTimelineAnimationRef(
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  timing: KeyframeAnimationOptions,
  active: boolean,
): RefCallback<NativeView> {
  const element = useRef<HTMLElement | null>(null);
  const setElement = useCallback((instance: NativeView | null) => {
    element.current = instance instanceof HTMLElement ? instance : null;
  }, []);

  useLayoutEffect(() => {
    const target = element.current;
    if (!active || !target) {
      return;
    }

    const animation = target.animate(keyframes, timing);
    animation.startTime = SHARED_TIMELINE_START_MS;
    return () => {
      animation.cancel();
    };
  }, [active, keyframes, timing]);

  return setElement;
}

import { useCallback } from "react";
import type { LayoutChangeEvent } from "react-native";
import {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

const EXIT_TIMING = { duration: 180, easing: Easing.inOut(Easing.quad) };

/**
 * Fades and collapses a sidebar row before it leaves the list, so the rows below slide up
 * into its place. The row is expected to unmount once `collapse` resolves.
 */
export function useSidebarRowExitAnimation() {
  const height = useSharedValue(0);
  const progress = useSharedValue(1);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (progress.value === 1) {
        height.value = event.nativeEvent.layout.height;
      }
    },
    [height, progress],
  );

  const style = useAnimatedStyle(() =>
    progress.value === 1
      ? {}
      : { height: height.value * progress.value, opacity: progress.value, overflow: "hidden" },
  );

  const collapse = useCallback(
    () =>
      new Promise<void>((resolve) => {
        progress.value = withTiming(0, EXIT_TIMING, () => {
          runOnJS(resolve)();
        });
      }),
    [progress],
  );

  return { style, onLayout, collapse };
}

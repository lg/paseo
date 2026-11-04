import { useEffect, useMemo, type ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { toLoopTracks, type LoopMotion } from "@/components/ui/loop-motion";

/** Runs `motion` on its children forever, or holds its first frame when motion is reduced. */
export function LoopingView({
  motion,
  style,
  children,
}: {
  motion: LoopMotion;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(0);
  const tracks = useMemo(() => toLoopTracks(motion), [motion]);
  const phase = motion.phase ?? 0;

  useEffect(() => {
    if (reduceMotion) return;
    progress.value = withRepeat(
      withTiming(1, { duration: motion.duration, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(progress);
  }, [motion.duration, progress, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => {
    const at = (progress.value + phase) % 1;
    return {
      opacity: interpolate(at, tracks.offsets, tracks.opacity),
      transform: [
        { rotate: `${interpolate(at, tracks.offsets, tracks.rotate)}deg` },
        { scale: interpolate(at, tracks.offsets, tracks.scale) },
      ],
    };
  });
  const viewStyle = useMemo(() => [style, animatedStyle], [style, animatedStyle]);

  return <Animated.View style={viewStyle}>{children}</Animated.View>;
}

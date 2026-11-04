import { useMemo, type ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { sampleLoop, toWebKeyframes, type LoopMotion } from "@/components/ui/loop-motion";
import { useSharedTimelineAnimationRef } from "@/utils/shared-timeline-animation.web";

/**
 * Web version. Reanimated would tick on the JS thread every frame, so the loop is a Web Animation
 * the compositor runs. The inline style is the resting frame, which the animation covers while it
 * plays.
 */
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
  const keyframes = useMemo(() => toWebKeyframes(motion), [motion]);
  const timing = useMemo<KeyframeAnimationOptions>(
    () => ({
      duration: motion.duration,
      iterations: Number.POSITIVE_INFINITY,
      delay: -(motion.phase ?? 0) * motion.duration,
    }),
    [motion],
  );
  const ref = useSharedTimelineAnimationRef(keyframes, timing, !reduceMotion);
  const viewStyle = useMemo(() => {
    const frame = sampleLoop(motion, motion.phase ?? 0);
    return [
      style,
      {
        opacity: frame.opacity,
        transform: [{ rotate: `${frame.rotate}deg` }, { scale: frame.scale }],
      },
    ];
  }, [motion, style]);

  return (
    <View ref={ref} style={viewStyle}>
      {children}
    </View>
  );
}

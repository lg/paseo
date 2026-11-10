import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Animated, Easing, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { toLoopTracks, type LoopMotion } from "@/components/ui/loop-motion";

/**
 * Runs `motion` on its children forever, or holds its first frame when motion is reduced.
 *
 * React Native's Animated on the native driver, not Reanimated, which would commit the shadow tree
 * on every frame for as long as the loop is on screen. See `status-ring/clock.ts`.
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
  const [progress] = useState(() => new Animated.Value(0));
  const tracks = useMemo(() => toLoopTracks(motion), [motion]);
  const phase = motion.phase ?? 0;

  useEffect(() => {
    if (reduceMotion) return;
    progress.setValue(0);
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: motion.duration,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [motion.duration, progress, reduceMotion]);

  const viewStyle = useMemo(() => {
    const at = Animated.modulo(Animated.add(progress, phase), 1);
    const track = (outputRange: number[] | string[]) =>
      at.interpolate({ inputRange: tracks.offsets, outputRange });
    return [
      style,
      {
        opacity: track(tracks.opacity),
        transform: [
          { rotate: track(tracks.rotate.map((degrees) => `${degrees}deg`)) },
          { scale: track(tracks.scale) },
        ],
      },
    ];
  }, [phase, progress, style, tracks]);

  return <Animated.View style={viewStyle}>{children}</Animated.View>;
}

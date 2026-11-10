import { memo, useMemo } from "react";
import { Animated, View } from "react-native";
import {
  StatusRingFrame,
  type StatusRingProps,
  rotatorStyles,
  styles,
} from "@/components/status-ring/frame";
import { useStatusRingRotation } from "@/components/status-ring/clock";

/**
 * Native running indicator. The rotation is one shared native-driven value rather than
 * per-instance timing, so a ring that mounts mid-flight is already in phase — see `clock.ts`.
 *
 * The rotated view carries no theme-tracked style; the coloured arc is nested inside it, on a
 * view the animation never touches.
 */
export const StatusRing = memo(function StatusRing({ backdrop }: StatusRingProps) {
  const rotation = useStatusRingRotation();
  const rotatorStyle = useMemo(
    () => [rotatorStyles.rotator, rotation ? { transform: [{ rotate: rotation }] } : null],
    [rotation],
  );

  return (
    <StatusRingFrame backdrop={backdrop}>
      <Animated.View style={rotatorStyle}>
        <View style={styles.arc} />
      </Animated.View>
    </StatusRingFrame>
  );
});

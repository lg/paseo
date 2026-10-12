import { useMemo, type ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useSharedTimelineAnimationRef } from "@/utils/shared-timeline-animation.web";

const PULSE_KEYFRAMES: Keyframe[] = [{ opacity: 0 }, { opacity: 0.85 }, { opacity: 0 }];
const HIDDEN = { opacity: 0 } as const;

/**
 * A running tool call's highlight on web: the highlighted copy of the label row fades in and out.
 * Opacity runs on the compositor, so the label is never repainted. A sweeping gradient animated
 * `background-position` on clipped text, which repainted it every frame for as long as the tool
 * ran.
 */
export function ToolCallShimmerPulse({
  durationSeconds,
  style,
  children,
}: {
  durationSeconds: number;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const timing = useMemo<KeyframeAnimationOptions>(
    () => ({
      duration: durationSeconds * 1000,
      easing: "ease-in-out",
      iterations: Number.POSITIVE_INFINITY,
    }),
    [durationSeconds],
  );
  const ref = useSharedTimelineAnimationRef(PULSE_KEYFRAMES, timing, useRetainedPanelActive());
  const pulseStyle = useMemo(() => [style, HIDDEN], [style]);

  return (
    <View ref={ref} style={pulseStyle} pointerEvents="none">
      {children}
    </View>
  );
}

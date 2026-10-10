import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import type { AgentControlIcon } from "@/agent-controls/icons";
import { isWeb } from "@/constants/platform";
import type { FeatureToggleGlyphState } from "./use-feature-toggle-check";

const PULSE_MS = 650;
const SETTLE_MS = 450;
const pulseEasing = Easing.inOut(Easing.ease);

// A toggle icon that fills in when on. While the daemon checks the toggle, the fill pulses and
// glows (web only), then settles to solid once the toggle is confirmed.
export function FeatureToggleGlyph({
  icon: Icon,
  size,
  strokeWidth,
  color,
  state,
}: {
  icon: AgentControlIcon;
  size: number;
  strokeWidth?: number;
  color: string;
  state: FeatureToggleGlyphState;
}) {
  const fill = useSharedValue(state === "on" ? 1 : 0);
  const glow = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(fill);
    cancelAnimation(glow);
    if (state === "checking") {
      fill.value = withRepeat(
        withSequence(
          withTiming(0.85, { duration: PULSE_MS, easing: pulseEasing }),
          withTiming(0.25, { duration: PULSE_MS, easing: pulseEasing }),
        ),
        -1,
      );
      glow.value = withRepeat(
        withSequence(
          withTiming(1, { duration: PULSE_MS, easing: pulseEasing }),
          withTiming(0.2, { duration: PULSE_MS, easing: pulseEasing }),
        ),
        -1,
      );
      return;
    }
    if (state === "on") {
      fill.value = withTiming(1, { duration: SETTLE_MS });
      glow.value = withTiming(0, { duration: SETTLE_MS });
      return;
    }
    fill.value = 0;
    glow.value = 0;
  }, [fill, glow, state]);

  const fillStyle = useAnimatedStyle(() => ({ opacity: fill.value }));
  const glowStyle = useAnimatedStyle(() => ({ opacity: glow.value }));

  return (
    <View style={styles.container}>
      {isWeb ? (
        <Animated.View style={[styles.layer, styles.glow, glowStyle]}>
          <Icon size={size} strokeWidth={strokeWidth} color={color} fill={color} />
        </Animated.View>
      ) : null}
      <Animated.View style={[styles.layer, fillStyle]}>
        <Icon size={size} strokeWidth={strokeWidth} color={color} fill={color} />
      </Animated.View>
      <View style={styles.layer}>
        <Icon size={size} strokeWidth={strokeWidth} color={color} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Fills the toolbar glyph slot, which is sized to the icon.
  container: {
    width: "100%",
    height: "100%",
  },
  layer: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  glow: { filter: "blur(3px)" },
});

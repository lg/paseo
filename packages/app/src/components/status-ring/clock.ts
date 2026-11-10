import { useLayoutEffect } from "react";
import { Animated, Easing } from "react-native";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { STATUS_RING_PERIOD_MS } from "@/components/status-ring/geometry";

// One turn, 0 to 1, shared by every ring so they stay in step.
//
// React Native's own `Animated` with the native driver, not Reanimated: Reanimated commits the
// shadow tree on every frame an animated style changes, and a ring turns for as long as an agent
// runs. Unistyles' commit after a window-size change (a fold, a rotation) then loses the race to
// those commits on every retry, which freezes the JS thread and trips React Native's
// commit-exhaustion assert in debug builds. The native driver sets the transform on the view and
// leaves the shadow tree alone.
const turn = new Animated.Value(0);
const rotation = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
let activeRings = 0;
let spin: Animated.CompositeAnimation | null = null;

/** The shared rotation for a ring on screen, or null for a hidden retained one, which stays still. */
export function useStatusRingRotation(): Animated.AnimatedInterpolation<string> | null {
  const active = useRetainedPanelActive();

  useLayoutEffect(() => {
    if (!active) return;
    activeRings += 1;
    if (activeRings === 1) {
      // The last loop stopped mid-turn, and a loop repeats from where it starts.
      turn.setValue(0);
      spin = Animated.loop(
        Animated.timing(turn, {
          toValue: 1,
          duration: STATUS_RING_PERIOD_MS,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      );
      spin.start();
    }
    return () => {
      activeRings -= 1;
      if (activeRings === 0) {
        spin?.stop();
        spin = null;
      }
    };
  }, [active]);

  return active ? rotation : null;
}

import { useMemo } from "react";
import { View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useRetainedPanelActive } from "@/components/retained-panel";
import {
  SYNCED_LOADER_DURATION_MS,
  SYNCED_LOADER_DOT_COUNT,
  getSyncedLoaderDotKeyframes,
  getSyncedLoaderDotOpacity,
} from "@/components/synced-loader-state";
import {
  useSyncedLoaderLayout,
  type SyncedLoaderDotLayout,
} from "@/components/synced-loader-layout";
import { useSharedTimelineAnimationRef } from "@/utils/shared-timeline-animation.web";

const DOT_KEYFRAMES = Array.from({ length: SYNCED_LOADER_DOT_COUNT }, (_, dot) =>
  getSyncedLoaderDotKeyframes(dot),
);
const DOT_TIMING: KeyframeAnimationOptions = {
  duration: SYNCED_LOADER_DURATION_MS,
  iterations: Number.POSITIVE_INFINITY,
};

/**
 * Web loader. Reanimated runs its clock on the JS thread on web, which woke the renderer on every
 * display frame for a glyph that changes six times a second. Each dot's opacity is a Web Animation
 * on the shared document timeline instead, so the compositor runs it.
 */
export function SyncedLoader({ size = 10, color }: { size?: number; color: string }) {
  const active = useRetainedPanelActive();
  const reduceMotion = useReducedMotion();
  const layout = useSyncedLoaderLayout(size, color);

  return (
    <View style={layout.containerStyle}>
      <View style={layout.gridStyle}>
        {layout.dots.map((dot) => (
          <SpinnerDot key={dot.key} dot={dot} animate={active && !reduceMotion} />
        ))}
      </View>
    </View>
  );
}

function SpinnerDot({ dot, animate }: { dot: SyncedLoaderDotLayout; animate: boolean }) {
  const keyframes = DOT_KEYFRAMES[dot.dotIndex] ?? DOT_KEYFRAMES[0];
  const ref = useSharedTimelineAnimationRef(keyframes, DOT_TIMING, animate);
  const dotStyle = useMemo(
    () => [dot.style, { opacity: getSyncedLoaderDotOpacity(0, dot.dotIndex) }],
    [dot],
  );

  return <View ref={ref} style={dotStyle} />;
}

import type { RefCallback } from "react";
import type { View as NativeView } from "react-native";
import { STATUS_RING_PERIOD_MS } from "@/components/status-ring/geometry";
import { useSharedTimelineAnimationRef } from "@/utils/shared-timeline-animation.web";

const STATUS_RING_KEYFRAMES: PropertyIndexedKeyframes = {
  transform: ["rotate(0deg)", "rotate(360deg)"],
};
const STATUS_RING_TIMING: KeyframeAnimationOptions = {
  duration: STATUS_RING_PERIOD_MS,
  easing: "linear",
  iterations: Number.POSITIVE_INFINITY,
};

export function useStatusRingAnimationRef(active: boolean): RefCallback<NativeView> {
  return useSharedTimelineAnimationRef(STATUS_RING_KEYFRAMES, STATUS_RING_TIMING, active);
}

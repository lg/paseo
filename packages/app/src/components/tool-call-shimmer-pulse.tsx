import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

/** Native draws its shimmer with a masked SVG gradient instead; see `message.tsx`. */
export function ToolCallShimmerPulse(_props: {
  durationSeconds: number;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  return null;
}

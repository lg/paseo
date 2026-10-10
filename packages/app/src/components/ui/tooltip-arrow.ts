import type { ViewStyle } from "react-native";

export const ARROW_SIZE = 10;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PlacedTooltip {
  x: number;
  y: number;
  actualSide: "top" | "bottom" | "left" | "right";
}

// A square turned 45 degrees, half outside the bubble edge that faces the trigger. Its two
// bordered sides form the tail's outline and its fill covers the bubble's border behind it.
export function getArrowStyle(trigger: Rect, tooltip: PlacedTooltip): ViewStyle {
  const inset = -(ARROW_SIZE / 2) - 1;
  const left = trigger.x + trigger.width / 2 - tooltip.x - ARROW_SIZE / 2;
  const top = trigger.y + trigger.height / 2 - tooltip.y - ARROW_SIZE / 2;
  switch (tooltip.actualSide) {
    case "top":
      return { bottom: inset, left, borderRightWidth: 1, borderBottomWidth: 1 };
    case "bottom":
      return { top: inset, left, borderLeftWidth: 1, borderTopWidth: 1 };
    case "left":
      return { right: inset, top, borderTopWidth: 1, borderRightWidth: 1 };
    case "right":
      return { left: inset, top, borderBottomWidth: 1, borderLeftWidth: 1 };
  }
}

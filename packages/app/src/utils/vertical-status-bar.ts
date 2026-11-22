export type VerticalStatusBarEdge = "left" | "right";

/**
 * iOS 27.1 can draw the status bar as a column down one side of the screen, as on both of the
 * iPhone Duo's screens, and reports it as a safe-area inset on that side with none on the other.
 * The column is on the right, except on the Duo's front screen held with its camera to the left.
 * Any other phone held sideways reports matching insets on both sides for its sensor housing.
 */
export function verticalStatusBarEdge(insets: {
  left: number;
  right: number;
}): VerticalStatusBarEdge | null {
  if (insets.right > 0 && insets.left === 0) return "right";
  if (insets.left > 0 && insets.right === 0) return "left";
  return null;
}

export function hasVerticalStatusBar(insets: { left: number; right: number }): boolean {
  return verticalStatusBarEdge(insets) !== null;
}

/**
 * The bottom inset to keep on a screen with a vertical status bar. The iPhone Duo's front screen
 * draws no home indicator but still reports a bottom inset, so content takes most of it back.
 */
export function resolveVerticalBarBottomInset(insets: {
  bottom: number;
  left: number;
  right: number;
}): number {
  if (!hasVerticalStatusBar(insets)) return insets.bottom;
  return Math.max(0, insets.bottom - VERTICAL_BAR_BOTTOM_GIVE_BACK);
}

/** Measured on the iPhone Duo's front screen. */
const VERTICAL_BAR_BOTTOM_GIVE_BACK = 20;

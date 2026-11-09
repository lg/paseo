/**
 * iOS 27.1 can draw the status bar as a column down the right side of the screen, as on both of the
 * iPhone Duo's screens, and reports it as a right safe-area inset with no left one. A phone held
 * sideways reports matching insets on both sides for its sensor housing instead.
 */
export function hasVerticalStatusBar(insets: { left: number; right: number }): boolean {
  return insets.right > 0 && insets.left === 0;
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

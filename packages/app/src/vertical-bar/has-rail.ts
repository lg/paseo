import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isNative } from "@/constants/platform";
import { useIsCompactFormFactor } from "@/constants/layout";
import {
  hasVerticalStatusBar,
  verticalStatusBarEdge,
  type VerticalStatusBarEdge,
} from "@/utils/vertical-status-bar";

/** Whether screens put their actions in the system's vertical bar, as on the iPhone Duo. */
export function useHasVerticalBarRail(): boolean {
  const insets = useSafeAreaInsets();
  return isNative && hasVerticalStatusBar(insets);
}

/** Which side the vertical bar is on, or null on a screen without one. */
export function useVerticalBarEdge(): VerticalStatusBarEdge | null {
  const insets = useSafeAreaInsets();
  return isNative ? verticalStatusBarEdge(insets) : null;
}

/**
 * The width of a vertical bar's strip down the left side, which the screens span and keep their
 * content clear of, and 0 anywhere else.
 */
export function useLeadingBarStripWidth(): number {
  const insets = useSafeAreaInsets();
  return isNative && verticalStatusBarEdge(insets) === "left" ? insets.left : 0;
}

// A bar button takes about 50 points of the bar, and the bar stops well short of the screen's
// ends. Below this height a bar holds six buttons at most.
const SHORT_VERTICAL_BAR_MAX_HEIGHT = 560;

/**
 * Whether the vertical bar is a short one, as on the iPhone Duo's front screen held sideways. Its
 * rails fold the buttons a taller bar spreads out into menus.
 */
export function useIsShortVerticalBar(): boolean {
  const hasVerticalBar = useHasVerticalBarRail();
  const { height } = useWindowDimensions();
  return hasVerticalBar && height < SHORT_VERTICAL_BAR_MAX_HEIGHT;
}

// A foldable iPhone's screens are squarer than any other iPhone's: 1.46 for the front screen and
// 1.42 for the inner, against 1.78 and up.
const FOLDABLE_MAX_ASPECT_RATIO = 1.6;

/**
 * Whether this is one of a foldable iPhone's screens, in either orientation. Its navigation-bar
 * items go down the vertical bar where the screen has one, and lay out across the top where it
 * doesn't: the inner screen in portrait, and the front screen held sideways.
 */
export function useIsFoldableScreen(): boolean {
  const { width, height } = useWindowDimensions();
  return (
    Platform.OS === "ios" &&
    Platform.constants.interfaceIdiom === "phone" &&
    Math.max(width, height) / Math.min(width, height) < FOLDABLE_MAX_ASPECT_RATIO
  );
}

/**
 * A wide layout (not a phone's) on a screen with a vertical bar, or on a foldable's screen without
 * one, where the same items sit in the navigation bar across the top.
 */
export function useHasWideVerticalBarRail(isCompact: boolean): boolean {
  const compactLayout = useIsCompactFormFactor();
  const hasVerticalBar = useHasVerticalBarRail();
  const isFoldable = useIsFoldableScreen();
  return (hasVerticalBar || isFoldable) && !isCompact && !compactLayout;
}

import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isNative } from "@/constants/platform";
import { useIsCompactFormFactor } from "@/constants/layout";
import { hasVerticalStatusBar } from "@/utils/vertical-status-bar";

/** Whether screens put their actions in the system's vertical bar, as on the iPhone Duo. */
export function useHasVerticalBarRail(): boolean {
  const insets = useSafeAreaInsets();
  return isNative && hasVerticalStatusBar(insets);
}

// No iPhone's own screen is this wide on its short side; a foldable's inner screen is.
const FOLDABLE_INNER_MIN_SIDE = 600;

/**
 * Whether this is a foldable iPhone's inner screen, in either orientation. In portrait it has no
 * vertical bar, so its navigation-bar items lay out across the top instead.
 */
export function useIsFoldableInnerScreen(): boolean {
  const { width, height } = useWindowDimensions();
  return (
    Platform.OS === "ios" &&
    Platform.constants.interfaceIdiom === "phone" &&
    Math.min(width, height) >= FOLDABLE_INNER_MIN_SIDE
  );
}

/**
 * A wide layout (not a phone's) on a screen with a vertical bar, or on a foldable's inner screen in
 * portrait, where the same items sit in the navigation bar across the top.
 */
export function useHasWideVerticalBarRail(isCompact: boolean): boolean {
  const compactLayout = useIsCompactFormFactor();
  const hasVerticalBar = useHasVerticalBarRail();
  const isFoldableInner = useIsFoldableInnerScreen();
  return (hasVerticalBar || isFoldableInner) && !isCompact && !compactLayout;
}

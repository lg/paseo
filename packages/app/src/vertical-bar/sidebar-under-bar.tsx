import { createContext, type ReactNode, useContext, useMemo } from "react";
import { View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { resolveDesktopSidebarWidth } from "@/components/desktop-sidebar-layout";
import { StyleSheet } from "react-native-unistyles";
import { isNative } from "@/constants/platform";
import { useHasVerticalBarRail, useIsFoldableInnerScreen } from "./has-rail";

/**
 * On a foldable's inner screen in portrait the bar runs across the top, and the pinned sidebar's
 * buttons belong at its leading end, above the sidebar. A navigation bar only spans the screens
 * under it, so while the sidebar is pinned there the screens span the whole window and keep their
 * content clear of the sidebar, which draws over them below the bar. This is the sidebar's width
 * while that's the case, and 0 otherwise.
 */
const SidebarUnderBarContext = createContext(0);

export const SidebarUnderBarProvider = SidebarUnderBarContext.Provider;

/** Whether the pinned sidebar sits under the bar, with its buttons at the bar's leading end. */
export function useIsSidebarUnderBar(): boolean {
  return useContext(SidebarUnderBarContext) > 0;
}

/** The width to provide: the pinned sidebar's while it's on screen under the bar, else 0. */
export function useSidebarUnderBarWidth(input: {
  isCompactLayout: boolean;
  sidebarVisible: boolean;
  sidebarWidth: number;
}): number {
  const isFoldableInner = useIsFoldableInnerScreen();
  const hasVerticalBar = useHasVerticalBarRail();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const underBar = isNative && !input.isCompactLayout && isFoldableInner && !hasVerticalBar;
  if (!underBar || !input.sidebarVisible) return 0;
  return resolveDesktopSidebarWidth({
    requestedWidth: input.sidebarWidth,
    viewportWidth: windowWidth - insets.left - insets.right,
  });
}

/**
 * Keeps a screen's content clear of a sidebar under the bar, and paints the strip beside it in the
 * sidebar's color so the bar's leading buttons sit on the sidebar. The tree stays the same with or
 * without the sidebar, so rotating or folding doesn't remount the screen.
 */
export function SidebarUnderBarClearance({ children }: { children: ReactNode }) {
  const width = useContext(SidebarUnderBarContext);
  const fillStyle = useMemo(() => [styles.fill, { paddingLeft: width }], [width]);
  const stripStyle = useMemo(() => [styles.strip, { width }], [width]);
  return (
    <View style={fillStyle}>
      {children}
      {width > 0 ? <View pointerEvents="none" style={stripStyle} /> : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  fill: { flex: 1 },
  strip: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: theme.colors.surfaceSidebar,
  },
}));

import { createContext, type ReactNode, useContext, useMemo } from "react";
import { View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { resolveDesktopSidebarWidth } from "@/components/desktop-sidebar-layout";
import { StyleSheet } from "react-native-unistyles";
import { isNative } from "@/constants/platform";
import { useIsFoldableScreen, useLeadingBarStripWidth, useVerticalBarEdge } from "./has-rail";
import { useLeadingStripSurfaceStore } from "./leading-strip-surface";

/**
 * A navigation bar only spans the screens under it, and its items only reach a place the screens
 * do. A docked sidebar keeps the screens from two such places: the leading end of a bar across the
 * top (a foldable's inner screen in portrait), where the sidebar's buttons belong above it, and a
 * vertical bar down the left side (the front screen held with its camera to the left). There the
 * screens span the whole window and keep their content clear of the sidebar, which draws over
 * them. This is the sidebar's width while that's the case, and 0 otherwise.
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
  const isFoldable = useIsFoldableScreen();
  const barEdge = useVerticalBarEdge();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // A bar down the right side is on the screens' own side of a docked sidebar.
  const underBar = isNative && !input.isCompactLayout && isFoldable && barEdge !== "right";
  if (!underBar || !input.sidebarVisible) return 0;
  return resolveDesktopSidebarWidth({
    requestedWidth: input.sidebarWidth,
    viewportWidth: windowWidth - insets.left - insets.right,
  });
}

/**
 * Keeps a screen's content clear of a sidebar under the bar and of a vertical bar's strip down the
 * left side. With the sidebar there it paints both in the sidebar's color, so the bar's buttons sit
 * on the sidebar. Without it the strip takes the surface the screen on display names for it. The
 * tree stays the same with or without the sidebar, so rotating or folding doesn't remount the
 * screen.
 */
export function SidebarUnderBarClearance({ children }: { children: ReactNode }) {
  const sidebarWidth = useContext(SidebarUnderBarContext);
  const stripWidth = useLeadingBarStripWidth();
  const screenSurface = useLeadingStripSurfaceStore((state) => state.surface);
  const clearance = stripWidth + sidebarWidth;
  const surface = sidebarWidth > 0 ? "sidebar" : screenSurface;
  const width = sidebarWidth > 0 ? clearance : stripWidth;
  const fillStyle = useMemo(() => [styles.fill, { paddingLeft: clearance }], [clearance]);
  const stripStyle = useMemo(
    () => [styles.strip, surface === "workspace" && styles.workspaceStrip, { width }],
    [surface, width],
  );
  return (
    <View style={fillStyle}>
      {children}
      {width > 0 && surface ? <View pointerEvents="none" style={stripStyle} /> : null}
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
  workspaceStrip: {
    backgroundColor: theme.colors.surfaceWorkspace,
  },
}));

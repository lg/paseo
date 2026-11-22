import { useMemo, type ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { useWindowLayout } from "./context";
import { resolveWorkspaceActionPlacement, type DesktopDivisionLayout } from "./model";

/** Consume horizontal safe areas once, including compact content beside a vertical bar. */
export function WindowLayoutSurface({
  children,
  compact,
  style,
  leftPadding,
  rightPadding,
}: {
  children: ReactNode;
  compact: boolean;
  style: StyleProp<ViewStyle>;
  /**
   * Replace the side safe-area insets as the padding. Zero lets the content reach the edge
   * under a vertical status bar, which a navigation bar needs to lay its items down that bar.
   */
  leftPadding?: number;
  rightPadding?: number;
}) {
  const insets = useSafeAreaInsets();
  const usesBar = resolveWorkspaceActionPlacement(useWindowLayout()) === "vertical-bar";
  const paddingLeft = leftPadding ?? insets.left;
  const paddingRight = rightPadding ?? insets.right;
  const surfaceStyle = useMemo(
    () => [style, (!compact || usesBar) && { paddingLeft, paddingRight }],
    [style, compact, usesBar, paddingLeft, paddingRight],
  );
  const contentInsets = useMemo(
    () => (compact && usesBar ? { ...insets, left: 0, right: 0 } : insets),
    [compact, usesBar, insets],
  );
  return (
    <View style={surfaceStyle}>
      <SafeAreaInsetsContext.Provider value={contentInsets}>
        {children}
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

export function WindowLayoutDivisionGap({
  layout,
  sidebarVisible,
  compact,
}: {
  layout: DesktopDivisionLayout | null;
  sidebarVisible: boolean;
  compact: boolean;
}) {
  const style = useMemo(
    () => ({
      width: layout ? layout.gap + (sidebarVisible ? 0 : layout.sidebarWidth) : 0,
    }),
    [layout, sidebarVisible],
  );
  return !compact && layout ? <View style={[styles.divisionGap, style]} /> : null;
}

const styles = StyleSheet.create((theme) => ({
  divisionGap: {
    backgroundColor: theme.colors.surfaceSidebar,
    borderRightWidth: 1,
    borderRightColor: theme.colors.border,
  },
}));

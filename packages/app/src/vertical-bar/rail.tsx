import { Stack } from "expo-router";
import { type ReactNode, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { SidebarStripBackdrop } from "./sidebar-rail";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHasVerticalBarRail } from "./has-rail";

// The rail's items are navigation-bar items; the bar itself stays invisible and untitled, so only
// the rail shows. The system's own back button is hidden: screens put their back button in the
// rail themselves, because several go back somewhere other than the previous route.
const RAIL_SCREEN_OPTIONS = {
  headerTransparent: true,
  title: "",
  headerBackVisible: false,
} as const;

export { useHasVerticalBarRail } from "./has-rail";

/**
 * Puts `children` (`Stack.Toolbar` buttons and menus) in the system's vertical bar. iOS moves a
 * screen's navigation-bar items there on the iPhone Duo and draws the rail itself. The items belong
 * to the native screen, which retained workspace deck entries share, so render this only from the
 * entry on display.
 */
export function VerticalBarRail({
  children,
  leading,
}: {
  children: ReactNode;
  /**
   * Items for the bar's leading end. A vertical bar has one end, so pass these only where the bar
   * runs across the top (a foldable's inner screen in portrait), which has room at both.
   */
  leading?: ReactNode;
}) {
  return (
    <>
      <Stack.Screen options={RAIL_SCREEN_OPTIONS} />
      {leading ? <Stack.Toolbar placement="left">{leading}</Stack.Toolbar> : null}
      <Stack.Toolbar placement="right">{children}</Stack.Toolbar>
    </>
  );
}

/**
 * Keeps a screen's content clear of the vertical bar's strip, which the bar's buttons fill the whole
 * way down. Stacks wrap each screen in it; a screen that lays out its own strip opts out there.
 */
export function VerticalBarStripClearance({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const hasRail = useHasVerticalBarRail();
  const style = useMemo(() => [styles.fill, { paddingRight: insets.right }], [insets.right]);
  if (!hasRail) return children;
  return (
    <View style={style}>
      {children}
      <SidebarStripBackdrop />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});

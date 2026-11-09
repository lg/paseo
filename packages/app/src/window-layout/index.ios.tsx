import { useCallback, useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { requireNativeViewManager } from "expo-modules-core";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  TopBandContext,
  WindowInsetsContext,
  WindowLayoutContext,
  useWindowLayout,
} from "./context";
import { resolveSafeAreaInsets, resolveTopBand, type WindowLayout } from "./model";

export { useWindowLayout } from "./context";
export { WindowLayoutActions, WindowLayoutActionsHost } from "./actions";
export { WindowLayoutSurface, WindowLayoutDivisionGap } from "./surface";
export { useTopBand } from "./context";
export { WindowSafeArea, useWindowSafeAreaInsets } from "./window-safe-area";
export {
  resolveDesktopDivisionLayout,
  resolveWorkspaceActionPlacement,
  resolveWorkspaceBarActions,
} from "./model";
export type { DesktopDivisionLayout, TopBand, WindowLayout, WindowLayoutRect } from "./model";

const GeometryProbe = requireNativeViewManager<
  ViewProps & {
    onGeometryChange: (event: NativeSyntheticEvent<WindowLayout>) => void;
  }
>("PaseoWindowLayout");

export function WindowLayoutProvider({ children }: { children: ReactNode }) {
  const [geometry, setGeometry] = useState<WindowLayout | null>(null);
  const onGeometryChange = useCallback(
    (event: NativeSyntheticEvent<WindowLayout>) => setGeometry(withoutBars(event.nativeEvent)),
    [],
  );
  return (
    <WindowLayoutContext.Provider value={geometry}>
      <View style={styles.root}>
        <GeometryProbe
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          onGeometryChange={onGeometryChange}
        />
        <WindowSafeAreaInsets>{children}</WindowSafeAreaInsets>
      </View>
    </WindowLayoutContext.Provider>
  );
}

/**
 * The one top and bottom inset every descendant reads through `useSafeAreaInsets()`, and
 * the top band that `WindowChromeProvider` reads through `useTopBand()`.
 */
function WindowSafeAreaInsets({ children }: { children: ReactNode }) {
  const systemInsets = useSafeAreaInsets();
  const layout = useWindowLayout();
  const insets = useMemo(() => resolveSafeAreaInsets(systemInsets, layout), [systemInsets, layout]);
  const topBand = useMemo(
    () => resolveTopBand(systemInsets.top, layout),
    [systemInsets.top, layout],
  );
  return (
    <TopBandContext.Provider value={topBand}>
      <WindowInsetsContext.Provider value={insets}>
        <SafeAreaInsetsContext.Provider value={insets}>{children}</SafeAreaInsetsContext.Provider>
      </WindowInsetsContext.Provider>
    </TopBandContext.Provider>
  );
}

/**
 * The fork puts the workspace's buttons in the system's own bar (see `vertical-bar/`), which
 * UIKit lays out down a vertical bar or across the top by itself. So the window's bars and fold
 * divisions are left out here, and nothing downstream draws its own buttons into them or splits
 * the layout at the fold. The bottom clearance and the occlusions stay.
 */
function withoutBars(layout: WindowLayout): WindowLayout {
  return { ...layout, verticalBarEdge: "none", verticalBar: null, topBar: null, divisions: [] };
}

const styles = StyleSheet.create({ root: { flex: 1 } });

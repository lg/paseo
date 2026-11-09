import { Stack } from "expo-router";
import { useIsFocused, useNavigation } from "expo-router/react-navigation";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { StyleSheet, View } from "react-native";
import { SidebarStripBackdrop } from "./sidebar-rail";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHasVerticalBarRail } from "./has-rail";

// The rail's items are navigation-bar items; the bar itself stays invisible and untitled, so only
// the rail shows. The system's own back button is hidden: screens put their back button in the
// rail themselves, because several go back somewhere other than the previous route.
export const RAIL_SCREEN_OPTIONS = {
  headerTransparent: true,
  title: "",
  headerBackVisible: false,
} as const;

export { useHasVerticalBarRail } from "./has-rail";

interface RailItems {
  children: ReactNode;
  leading?: ReactNode;
}

interface RailHost {
  publish: (owner: string, items: RailItems) => void;
  release: (owner: string) => void;
}

const RailHostContext = createContext<RailHost | null>(null);

/**
 * Puts `children` (`Stack.Toolbar` buttons and menus) in the system's vertical bar. iOS moves a
 * screen's navigation-bar items there on the iPhone Duo and draws the rail itself. The items belong
 * to the native screen, which retained workspace deck entries share, so render this only from the
 * entry on display. Inside a `VerticalBarRailHost` the host's screen shows them instead.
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
  const host = useContext(RailHostContext);
  if (host) {
    return (
      <HostedRail host={host} leading={leading}>
        {children}
      </HostedRail>
    );
  }
  return <ScreenRail leading={leading}>{children}</ScreenRail>;
}

function ScreenRail({ children, leading }: RailItems) {
  return (
    <>
      <Stack.Screen options={RAIL_SCREEN_OPTIONS} />
      {leading ? <Stack.Toolbar placement="left">{leading}</Stack.Toolbar> : null}
      <Stack.Toolbar placement="right">{children}</Stack.Toolbar>
    </>
  );
}

/**
 * Hands the focused screen's items to the host. A screen covered within the nested stack gives
 * them back; one whose whole stack is covered keeps them, so they're in place when it returns.
 */
function HostedRail({ host, children, leading }: RailItems & { host: RailHost }) {
  const owner = useId();
  const isFocused = useIsFocused();
  const navigation = useNavigation();
  const coveredInStack = !isFocused && (navigation.getParent()?.isFocused() ?? true);
  useLayoutEffect(() => {
    if (isFocused) host.publish(owner, { children, leading });
    else if (coveredInStack) host.release(owner);
  }, [children, coveredInStack, host, isFocused, leading, owner]);
  useEffect(() => () => host.release(owner), [host, owner]);
  return null;
}

/**
 * Shows the vertical bar items of the screens in a nested stack on the parent stack's screen, which
 * owns the navigation bar the parent's other screens use. Switching between them then changes the
 * items of one bar, which iOS morphs, instead of hiding one bar and fading another in.
 */
export function VerticalBarRailHost({ children }: { children: ReactNode }) {
  const [rail, setRail] = useState<(RailItems & { owner: string }) | null>(null);
  const host = useMemo<RailHost>(
    () => ({
      publish: (owner, items) => setRail({ owner, ...items }),
      release: (owner) => setRail((current) => (current?.owner === owner ? null : current)),
    }),
    [],
  );
  return (
    <RailHostContext.Provider value={host}>
      {children}
      {rail ? <ScreenRail leading={rail.leading}>{rail.children}</ScreenRail> : null}
    </RailHostContext.Provider>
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

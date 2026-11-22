import { Stack } from "expo-router";
import { type ReactElement, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useIsCompactFormFactor } from "@/constants/layout";
import { selectIsAgentListOpen, usePanelStore } from "@/stores/panel-store";
import {
  useHasVerticalBarRail,
  useHasWideVerticalBarRail,
  useIsShortVerticalBar,
} from "./has-rail";
import { VerticalBarRail } from "./rail";
import { useSidebarRailGroups } from "./sidebar-rail";
import { toolbarGroupBreak } from "./toolbar-menu";

interface MenuScreenRailItems {
  /** Set where the bar runs across the top (a foldable's inner screen in portrait). */
  leading?: ReactElement[];
  trailing: ReactElement[];
}

/**
 * The bar of a screen with the menu header (home, New Workspace, settings) on the iPhone Duo. It
 * keeps the sidebar's buttons whether or not the sidebar is open, so new workspace, search and
 * settings stay one tap away: the toggle, search and the new workspace menu, the screen's
 * `actions`, then the sidebar footer's buttons, which the bar across the top and a short vertical
 * bar fold into a ⋯. The sidebar draws none of these itself while a bar holds them.
 */
export function MenuScreenRail(props: { wide: boolean; actions?: ReactElement[] }): ReactElement {
  const { leading, trailing } = useMenuScreenRailItems(props);
  return <VerticalBarRail leading={leading}>{trailing}</VerticalBarRail>;
}

function useMenuScreenRailItems({
  wide,
  actions = [],
}: {
  wide: boolean;
  actions?: ReactElement[];
}): MenuScreenRailItems {
  const { t } = useTranslation();
  const isCompact = !wide;
  const sidebarOpen = usePanelStore((state) => selectIsAgentListOpen(state, { isCompact }));
  const toggleAgentList = usePanelStore((state) => state.toggleAgentListForLayout);
  const hasVerticalBar = useHasVerticalBarRail();
  const shortBar = useIsShortVerticalBar();
  const handleToggleSidebar = useCallback(
    () => toggleAgentList({ isCompact }),
    [isCompact, toggleAgentList],
  );
  const { main, footer, more } = useSidebarRailGroups({
    toggle: (
      <Stack.Toolbar.Button
        key="sidebar-toggle"
        icon="sidebar.leading"
        selected={sidebarOpen}
        onPress={handleToggleSidebar}
      >
        {t("shell.menu.toggleSidebar")}
      </Stack.Toolbar.Button>
    ),
    closeBeforeNavigate: isCompact,
  });
  // The phone sidebar covers the screen, so the screen's own actions step aside while it's open.
  const leading = sidebarOpen && isCompact ? main : [...main, ...actions];
  // Across the top the sidebar's buttons are one group at the leading end, its footer's folded
  // into a ⋯, whether or not the sidebar is open. The screen's own actions take the other end.
  if (!hasVerticalBar) return { leading: [...main, more], trailing: actions };
  if (shortBar) return { trailing: [...leading, more] };
  return { trailing: [...leading, toolbarGroupBreak("footer-gap"), ...footer] };
}

/**
 * The menu screens' bar items as `Stack.Screen` children, for routes declared in a layout. A pushed
 * screen's own `Stack.Toolbar` only reaches the bar a render after the push, so the bar would empty
 * and fade back in. Declared up front, the items are there for the push and iOS morphs the bar from
 * the previous screen's, matching items by their keys. The screen's own rail then takes over.
 */
export function useMenuScreenRouteToolbar(): ReactElement[] | null {
  const isCompact = useIsCompactFormFactor();
  const hasVerticalBar = useHasVerticalBarRail();
  const hasWideRail = useHasWideVerticalBarRail(false);
  const { leading, trailing } = useMenuScreenRailItems({ wide: !isCompact });
  if (isCompact ? !hasVerticalBar : !hasWideRail) return null;
  return [
    ...(leading
      ? [
          <Stack.Toolbar key="leading" placement="left">
            {leading}
          </Stack.Toolbar>,
        ]
      : []),
    <Stack.Toolbar key="trailing" placement="right">
      {trailing}
    </Stack.Toolbar>,
  ];
}

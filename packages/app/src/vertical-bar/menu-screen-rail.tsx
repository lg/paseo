import { Stack } from "expo-router";
import { type ReactElement, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { selectIsAgentListOpen, usePanelStore } from "@/stores/panel-store";
import { useHasVerticalBarRail } from "./has-rail";
import { VerticalBarRail } from "./rail";
import { useSidebarRailGroups } from "./sidebar-rail";
import { toolbarGroupBreak } from "./toolbar-menu";

/**
 * The bar of a screen with the menu header (home, New Workspace, settings) on the iPhone Duo. It
 * keeps the sidebar's buttons whether or not the sidebar is open, so new workspace, search and
 * settings stay one tap away: the toggle, search and the new workspace menu, the screen's
 * `actions`, then the sidebar footer's buttons. On a wide layout the sidebar is pinned beside the
 * screen and hides its own search and `+`, which live here.
 */
export function MenuScreenRail({
  wide,
  actions = [],
}: {
  wide: boolean;
  actions?: ReactElement[];
}): ReactElement {
  const { t } = useTranslation();
  const isCompact = !wide;
  const sidebarOpen = usePanelStore((state) => selectIsAgentListOpen(state, { isCompact }));
  const toggleAgentList = usePanelStore((state) => state.toggleAgentListForLayout);
  const hasVerticalBar = useHasVerticalBarRail();
  const handleToggleSidebar = useCallback(
    () => toggleAgentList({ isCompact }),
    [isCompact, toggleAgentList],
  );
  const { main, footer } = useSidebarRailGroups({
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
  // A foldable's inner screen in portrait has the bar across the top, with room at both ends.
  if (!hasVerticalBar) return <VerticalBarRail leading={leading}>{footer}</VerticalBarRail>;
  return (
    <VerticalBarRail>{[...leading, toolbarGroupBreak("footer-gap"), ...footer]}</VerticalBarRail>
  );
}

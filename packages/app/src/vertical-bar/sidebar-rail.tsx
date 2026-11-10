// Native menu items are plain props that UIKit rebuilds with the menu, not memoized children, so
// their handlers are built with them.
/* oxlint-disable react-perf/jsx-no-new-function-as-prop */
import { router, Stack } from "expo-router";
import type { ReactElement } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet } from "react-native-unistyles";
import { useHasVerticalBarRail } from "./has-rail";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";
import { selectIsAgentListOpen, usePanelStore } from "@/stores/panel-store";
import { useOpenAddProject } from "@/hooks/use-open-add-project";
import { openHostOverview } from "@/navigation/settings-navigation";
import { useHosts } from "@/runtime/host-runtime";
import { buildSettingsAddHostRoute, buildSettingsRoute } from "@/utils/host-routes";
import { useSidebarRailStore } from "./sidebar-rail-store";
import { toolbarGroupBreak, toolbarMenuItems } from "./toolbar-menu";

/** Whether the phone sidebar is open, which hands the vertical bar to its buttons. */
export function useIsSidebarOpen(): boolean {
  return usePanelStore((state) => selectIsAgentListOpen(state, { isCompact: true }));
}

/**
 * The sidebar's buttons in the vertical bar, in Apple's order: close first, then search and the
 * new workspace menu, then the footer's buttons as a group of their own. Any route's rail renders
 * these while the sidebar is open. They're elements, not a component, because the toolbar only
 * reads its direct `Button` and `Menu` children.
 *
 * The first button is the sidebar's toggle, highlighted while the sidebar is open, the same button
 * that opened it. The phone sidebar covers the screen, so leaving for another screen closes it. A
 * foldable's inner screen passes its own toggle and keeps the sidebar open.
 */
export function useSidebarRailItems(options: SidebarRailOptions = {}): ReactElement[] {
  const { main, footer } = useSidebarRailGroups(options);
  return [...main, toolbarGroupBreak("footer-gap"), ...footer];
}

interface SidebarRailOptions {
  toggle?: ReactElement;
  closeBeforeNavigate?: boolean;
}

/**
 * `useSidebarRailItems`' two groups apart, for a bar that places them at different ends: the
 * sidebar's main buttons, and its footer's.
 */
export function useSidebarRailGroups(options: SidebarRailOptions = {}): {
  main: ReactElement[];
  footer: ReactElement[];
  /** The footer's buttons as one ⋯, for a bar with no room for them: the one across the top. */
  more: ReactElement;
} {
  const { t } = useTranslation();
  const { toggle, closeBeforeNavigate = true } = options;
  const closeSidebar = usePanelStore((state) => state.showMobileAgent);
  const openSearch = useKeyboardShortcutsStore((state) => state.setCommandCenterOpen);
  const newWorkspaceMenu = useSidebarRailStore((state) => state.newWorkspaceMenu);
  const helpMenu = useSidebarRailStore((state) => state.helpMenu);
  const openProjectPicker = useOpenAddProject();
  const hosts = useHosts();
  // Leaving the sidebar for another screen closes it first, as its own footer buttons do.
  const go = (action: () => void) => () => {
    if (closeBeforeNavigate) closeSidebar();
    action();
  };
  const main = [
    toggle ?? (
      <Stack.Toolbar.Button
        key="sidebar-toggle"
        icon="sidebar.leading"
        selected
        onPress={closeSidebar}
      >
        {t("sidebar.actions.closeSidebar")}
      </Stack.Toolbar.Button>
    ),
    <Stack.Toolbar.Button key="search" icon="magnifyingglass" onPress={() => openSearch(true)}>
      {t("common.actions.search")}
    </Stack.Toolbar.Button>,
    <Stack.Toolbar.Menu key="new" icon="plus" title={t("sidebar.actions.newWorkspace")}>
      {toolbarMenuItems(newWorkspaceMenu)}
    </Stack.Toolbar.Menu>,
  ];
  const hostsMenu = (
    <Stack.Toolbar.Menu key="hosts" icon="server.rack" title={t("sidebar.actions.hosts")}>
      <Stack.Toolbar.Menu inline>
        {hosts.map((host) => (
          <Stack.Toolbar.MenuAction
            key={host.serverId}
            icon="desktopcomputer"
            onPress={go(() => openHostOverview(host.serverId))}
          >
            {host.label?.trim() || host.serverId}
          </Stack.Toolbar.MenuAction>
        ))}
      </Stack.Toolbar.Menu>
      <Stack.Toolbar.Menu inline>
        <Stack.Toolbar.MenuAction
          icon="plus"
          onPress={go(() => router.push(buildSettingsAddHostRoute(Date.now())))}
        >
          {t("settings.addHost")}
        </Stack.Toolbar.MenuAction>
      </Stack.Toolbar.Menu>
    </Stack.Toolbar.Menu>
  );
  const helpMenuItem = (
    <Stack.Toolbar.Menu key="help" icon="questionmark.circle" title={t("sidebar.help.trigger")}>
      {toolbarMenuItems(helpMenu)}
    </Stack.Toolbar.Menu>
  );
  const openSettings = go(() => router.push(buildSettingsRoute()));
  const footer = [
    <Stack.Toolbar.Button
      key="add-project"
      icon="folder.badge.plus"
      onPress={() => void openProjectPicker()}
    >
      {t("sidebar.actions.addProject")}
    </Stack.Toolbar.Button>,
    hostsMenu,
    helpMenuItem,
    <Stack.Toolbar.Button key="settings" icon="gearshape" onPress={openSettings}>
      {t("sidebar.actions.settings")}
    </Stack.Toolbar.Button>,
  ];
  const more = (
    <Stack.Toolbar.Menu key="sidebar-more" icon="ellipsis" title={t("sidebar.actions.more")}>
      <Stack.Toolbar.MenuAction icon="folder.badge.plus" onPress={() => void openProjectPicker()}>
        {t("sidebar.actions.addProject")}
      </Stack.Toolbar.MenuAction>
      {hostsMenu}
      {helpMenuItem}
      <Stack.Toolbar.MenuAction icon="gearshape" onPress={openSettings}>
        {t("sidebar.actions.settings")}
      </Stack.Toolbar.MenuAction>
    </Stack.Toolbar.Menu>
  );
  return { main, footer, more };
}

/**
 * Paints the vertical bar's strip in the sidebar's color while the sidebar is open, so the sidebar
 * and the strip beside it read as one surface. Render it inside a screen that keeps clear of the
 * strip; it fills the strip behind the bar.
 */
export function SidebarStripBackdrop(): ReactElement | null {
  const insets = useSafeAreaInsets();
  const hasRail = useHasVerticalBarRail();
  const sidebarOpen = useIsSidebarOpen();
  if (!hasRail || !sidebarOpen) return null;
  return <View pointerEvents="none" style={[styles.strip, { width: insets.right }]} />;
}

const styles = StyleSheet.create((theme) => ({
  strip: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    backgroundColor: theme.colors.surfaceSidebar,
  },
}));

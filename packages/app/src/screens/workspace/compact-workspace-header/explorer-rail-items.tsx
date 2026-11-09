// Native menu items are plain props that UIKit rebuilds with the menu, not memoized children, so
// their handlers are built with them.
/* oxlint-disable react-perf/jsx-no-new-function-as-prop */
import { Stack } from "expo-router";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { HeadlessNativeMenu, type NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
import { WorkspaceNewTabMenuItems } from "@/screens/workspace/workspace-new-tab-menu";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";
import { useExplorerRailStore } from "@/vertical-bar/explorer-rail-store";
import { explorerActionToolbarItems, toolbarMenuItems } from "@/vertical-bar/toolbar-menu";
import { getFallbackTabOptionLabel, useWorkspaceTabFallbackLabels } from "./tab-switcher";
import { TAB_KIND_SYMBOLS } from "./tab-kind-symbols";

const NO_PANEL_KINDS: WorkspaceTabTarget["kind"][] = [];

/**
 * The explorer's controls in the vertical bar while it's open, in Apple's order: its toggle
 * (highlighted, closing it, as the sidebar's does) first, then its tabs as a tab bar, then the
 * menu that adds one. Elements, not a component, because the toolbar only reads its direct
 * `Button` and `Menu` children. `newTabMenu` comes from `ExplorerNewTabMenuSource`. The open tab's
 * header buttons follow, as their own group.
 *
 * `tabsAsMenu` folds the tabs and + into one menu under the open tab's icon, as the workspace's
 * tabs are, for a bar too short for a button each (the inner screen's top bar in portrait).
 */
export function useExplorerRailItems(input: {
  closeLabel: string;
  onClose: () => void;
  newTabMenu: NativeMenuSnapshot | null;
  tabsAsMenu?: boolean;
}): ReactElement[] {
  const { t } = useTranslation();
  const explorer = useExplorerRailStore((state) => state.explorer);
  const paneActions = useExplorerRailStore((state) => state.actions);
  const fallbackLabels = useWorkspaceTabFallbackLabels();
  const items: ReactElement[] = [
    <Stack.Toolbar.Button
      key="explorer-toggle"
      icon="sidebar.trailing"
      selected
      onPress={input.onClose}
    >
      {input.closeLabel}
    </Stack.Toolbar.Button>,
  ];
  if (!explorer) return items;
  const tabItems = explorer.tabs.map((tab) => ({
    key: tab.key,
    icon: TAB_KIND_SYMBOLS[tab.kind],
    label: getFallbackTabOptionLabel(tab, fallbackLabels),
    active: tab.tabId === explorer.activeTabId,
    select: () => explorer.selectTab(tab.tabId),
  }));
  const newTabTitle = t("workspace.tabs.actions.newTab");
  if (input.tabsAsMenu) {
    const active = tabItems.find((tab) => tab.active);
    items.push(
      <Stack.Toolbar.Menu
        key="tabs"
        icon={active?.icon ?? "rectangle.stack"}
        title={active?.label ?? newTabTitle}
      >
        <Stack.Toolbar.Menu inline>
          {tabItems.map((tab) => (
            <Stack.Toolbar.MenuAction
              key={tab.key}
              icon={tab.icon}
              isOn={tab.active}
              onPress={tab.select}
            >
              {tab.label}
            </Stack.Toolbar.MenuAction>
          ))}
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Menu icon="plus" title={newTabTitle}>
          {toolbarMenuItems(input.newTabMenu)}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar.Menu>,
    );
  } else {
    for (const tab of tabItems) {
      items.push(
        <Stack.Toolbar.Button
          key={tab.key}
          icon={tab.icon}
          selected={tab.active}
          onPress={tab.select}
        >
          {tab.label}
        </Stack.Toolbar.Button>,
      );
    }
    items.push(
      <Stack.Toolbar.Menu key="new-tab" icon="plus" title={newTabTitle}>
        {toolbarMenuItems(input.newTabMenu)}
      </Stack.Toolbar.Menu>,
    );
  }
  // The open tab's own buttons, a group below the explorer's.
  items.push(...explorerActionToolbarItems(paneActions));
  return items;
}

/** The explorer's `+` menu as nodes for the vertical bar: the tab strip's own `+` menu rows. */
export function ExplorerNewTabMenuSource({
  serverId,
  onChange,
}: {
  serverId: string;
  onChange: (menu: NativeMenuSnapshot) => void;
}) {
  const explorer = useExplorerRailStore((state) => state.explorer);
  const panePanelKinds = useMemo(
    () => (explorer ? explorer.tabs.map((tab) => tab.kind) : NO_PANEL_KINDS),
    [explorer],
  );
  if (!explorer) return null;
  return (
    <HeadlessNativeMenu onChange={onChange}>
      <WorkspaceNewTabMenuItems
        serverId={serverId}
        purpose="supporting"
        host="explorer"
        panePanelKinds={panePanelKinds}
        paneId={explorer.paneId}
      />
    </HeadlessNativeMenu>
  );
}

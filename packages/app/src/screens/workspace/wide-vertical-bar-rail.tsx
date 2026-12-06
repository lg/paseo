// Native menu items are plain props that UIKit rebuilds with the menu, not memoized children, so
// their handlers are built with them.
/* oxlint-disable react-perf/jsx-no-new-function-as-prop */
import { Stack } from "expo-router";
import { type ReactElement, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import type { NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
import {
  ExplorerNewTabMenuSource,
  useExplorerRailItems,
} from "@/screens/workspace/compact-workspace-header/explorer-rail-items";
import {
  WorkspaceHeaderMenuSource,
  type WorkspaceHeaderMenuMobileProps,
  type WorkspaceHeaderBarActions,
  type WorkspaceHeaderMenuNodes,
} from "@/screens/workspace/workspace-header-menu";
import {
  toolbarGroupBreak,
  toolbarMenuItems,
  workspaceActionsToolbarMenu,
} from "@/vertical-bar/toolbar-menu";
import { usePanelStore } from "@/stores/panel-store";
import { VerticalBarRail } from "@/vertical-bar/rail";
import { withUnistyles } from "react-native-unistyles";
import {
  railColorMapping,
  useTabPresentations,
  useTabsToolbarMenu,
  type RailColors,
  type TabPresentations,
} from "@/screens/workspace/compact-workspace-header/vertical-bar-rail";
import type { MobileWorkspaceTabSwitcherProps } from "@/screens/workspace/compact-workspace-header/tab-switcher";
import { useSidebarRailGroups } from "@/vertical-bar/sidebar-rail";
import { GitActionsSource, gitActionsToolbarMenu } from "@/vertical-bar/git-menu";
import {
  useHasVerticalBarRail,
  useHasWideVerticalBarRail,
  useIsShortVerticalBar,
} from "@/vertical-bar/has-rail";
import { useIsSidebarUnderBar } from "@/vertical-bar/sidebar-under-bar";

export interface WideWorkspaceRailProps {
  /** Only the workspace on display owns the bar's items. */
  active: boolean;
  serverId: string;
  workspaceDirectory: string | null;
  workspaceMenu: WorkspaceHeaderMenuMobileProps;
  /** The tabs, which the bar holds instead of the tab strip. */
  tabSwitcher: MobileWorkspaceTabSwitcherProps;
  explorerLabel: string;
  explorerOpen: boolean;
  onToggleExplorer: () => void;
}

/**
 * The wide workspace header's actions in the system's vertical bar, on a wide screen that has one
 * (the iPhone Duo's inner screen in landscape): the sidebar, the git actions, the workspace ⋯
 * (scripts and plugin buttons included) and the explorer. The tab strip stays in the content.
 */
export function WideWorkspaceRail(props: WideWorkspaceRailProps): ReactElement | null {
  const hasRail = useHasWideVerticalBarRail(false);
  if (!hasRail || !props.active) return null;
  return <WideWorkspaceRailItems {...props} />;
}

export { useHasWideVerticalBarRail } from "@/vertical-bar/has-rail";

function WideWorkspaceRailItems(props: WideWorkspaceRailProps): ReactElement {
  const [actionsMenu, setActionsMenu] = useState<WorkspaceHeaderMenuNodes | null>(null);
  const hasVerticalBar = useHasVerticalBarRail();
  const [explorerNewTabMenu, setExplorerNewTabMenu] = useState<NativeMenuSnapshot | null>(null);
  const [presentations, tabPresentationsSource, activeTabMenu] = useTabPresentations(
    props.tabSwitcher,
  );
  const railProps = { actionsMenu, explorerNewTabMenu, presentations, activeTabMenu };
  return (
    <>
      {tabPresentationsSource}
      <WorkspaceHeaderMenuSource
        props={props.workspaceMenu}
        actionsInBar={!hasVerticalBar && !props.explorerOpen}
        onChange={setActionsMenu}
      />
      <ExplorerNewTabMenuSource serverId={props.serverId} onChange={setExplorerNewTabMenu} />
      {props.workspaceDirectory ? (
        <GitActionsSource serverId={props.serverId} cwd={props.workspaceDirectory}>
          {(gitMenuSnapshot) => (
            <ThemedRailItems
              {...props}
              {...railProps}
              gitMenuSnapshot={gitMenuSnapshot}
              uniProps={railColorMapping}
            />
          )}
        </GitActionsSource>
      ) : (
        <ThemedRailItems
          {...props}
          {...railProps}
          gitMenuSnapshot={null}
          uniProps={railColorMapping}
        />
      )}
    </>
  );
}

function RailItems({
  actionsMenu,
  explorerNewTabMenu,
  presentations,
  activeTabMenu,
  gitMenuSnapshot,
  colors,
  ...props
}: WideWorkspaceRailProps & {
  actionsMenu: WorkspaceHeaderMenuNodes | null;
  explorerNewTabMenu: NativeMenuSnapshot | null;
  presentations: TabPresentations;
  activeTabMenu: NativeMenuSnapshot | null;
  gitMenuSnapshot: NativeMenuSnapshot | null;
  colors: RailColors;
}): ReactElement {
  const { t } = useTranslation();
  const sidebarOpen = usePanelStore((state) => state.desktop.agentListOpen);
  const toggleAgentList = usePanelStore((state) => state.toggleAgentListForLayout);
  const tabsMenu = useTabsToolbarMenu(props.tabSwitcher, presentations, colors, activeTabMenu);
  const hasVerticalBar = useHasVerticalBarRail();
  // A short vertical bar (the front screen held sideways) holds six buttons at most.
  const shortBar = useIsShortVerticalBar();
  const sidebarUnderBar = useIsSidebarUnderBar();
  const { explorerOpen, onToggleExplorer, tabSwitcher } = props;
  const activeTabId = tabSwitcher.activeTabKey;
  const showsFile = tabSwitcher.tabs.some(
    (tab) => tab.tabId === activeTabId && tab.target.kind === "file",
  );
  // No tab strip here, so a file opened from the chat gets a way back to it. Closing the tab
  // focuses the tab it was opened from.
  const backButton = showsFile ? (
    <Stack.Toolbar.Button
      key="back"
      icon="chevron.backward"
      onPress={() => void tabSwitcher.onCloseTab(activeTabId)}
    >
      {t("common.back")}
    </Stack.Toolbar.Button>
  ) : null;
  // The sidebar and the explorer don't both fit beside the chat here, so they take turns.
  const handleToggleSidebar = useCallback(() => {
    if (!sidebarOpen && explorerOpen) onToggleExplorer();
    toggleAgentList({ isCompact: false });
  }, [explorerOpen, onToggleExplorer, sidebarOpen, toggleAgentList]);
  const handleToggleExplorer = useCallback(() => {
    if (!explorerOpen && sidebarOpen) toggleAgentList({ isCompact: false });
    onToggleExplorer();
  }, [explorerOpen, onToggleExplorer, sidebarOpen, toggleAgentList]);
  const sidebarToggle = (
    <Stack.Toolbar.Button
      key="sidebar-toggle"
      icon="sidebar.leading"
      selected={sidebarOpen}
      onPress={handleToggleSidebar}
    >
      {t("shell.menu.toggleSidebar")}
    </Stack.Toolbar.Button>
  );
  const sidebarGroups = useSidebarRailGroups({ toggle: sidebarToggle, closeBeforeNavigate: false });
  const gitMenu = gitActionsToolbarMenu({
    key: "git",
    title: t("workspace.git.actions.menuTitle"),
    menu: gitMenuSnapshot,
  });
  const actionsTitle = t("workspace.header.actions.workspaceActions");
  const openExplorerItems = useExplorerRailItems({
    closeLabel: props.explorerLabel,
    onClose: handleToggleExplorer,
    newTabMenu: explorerNewTabMenu,
    tabsAsMenu: !hasVerticalBar || shortBar,
  });
  // While a panel is open the bar is mostly the panel's, as the phone's is, and the workspace
  // keeps its ⋯ with its tabs and git folded in (and the explorer, beside the sidebar) until the
  // panel closes. A short bar keeps git in the ⋯ with no panel open too, beside the tabs' button.
  const foldedMenu = (withTabs: boolean) => (
    <Stack.Toolbar.Menu key="workspace-actions" icon="ellipsis" title={actionsTitle}>
      {withTabs ? tabsMenu : null}
      {gitMenu}
      <Stack.Toolbar.Menu inline>{toolbarMenuItems(actionsMenu?.menu ?? null)}</Stack.Toolbar.Menu>
      {sidebarOpen ? (
        <Stack.Toolbar.Menu inline>
          <Stack.Toolbar.MenuAction icon="sidebar.trailing" onPress={handleToggleExplorer}>
            {props.explorerLabel}
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      ) : null}
    </Stack.Toolbar.Menu>
  );
  const explorerToggle = (
    <Stack.Toolbar.Button
      key="explorer-toggle"
      icon="sidebar.trailing"
      onPress={handleToggleExplorer}
    >
      {props.explorerLabel}
    </Stack.Toolbar.Button>
  );
  // Each state is one keyed list per end of the bar, and the toggles and the ⋯ keep their keys
  // across states, so the bar keeps those buttons instead of fading new ones in. A vertical bar
  // holds everything in one column. The bar across the top in portrait has room at both ends:
  // the sidebar and workspace at the leading end, the explorer at the trailing.
  const workspaceMenu = foldedMenu(true);
  let leading: ReactElement[];
  let trailing: ReactElement[];
  if (!hasVerticalBar && !explorerOpen) {
    ({ leading, trailing } = topBarItems({
      sidebarItems: sidebarUnderBar ? [...sidebarGroups.main, sidebarGroups.more] : [sidebarToggle],
      sidebarUnderBar,
      backButton,
      actionsMenu,
      tabsMenu,
      gitMenu,
      actionsTitle,
      snoozeTitle: t("workspaceSnooze.title"),
      explorer: { label: props.explorerLabel, toggle: handleToggleExplorer },
      explorerToggle,
    }));
  } else if (sidebarOpen) {
    // A short bar folds the sidebar footer's buttons into a ⋯, as the bar across the top does.
    leading = shortBar ? [...sidebarGroups.main, sidebarGroups.more] : sidebarGroups.main;
    trailing = shortBar
      ? [workspaceMenu]
      : [...sidebarGroups.footer, toolbarGroupBreak("workspace-gap"), workspaceMenu];
  } else if (explorerOpen) {
    leading = [backButton, sidebarToggle, workspaceMenu].filter(
      (item): item is ReactElement => item !== null,
    );
    trailing = openExplorerItems;
  } else {
    leading = [
      backButton,
      sidebarToggle,
      tabsMenu,
      ...(shortBar
        ? [foldedMenu(false)]
        : [gitMenu, workspaceActionsToolbarMenu(actionsMenu, actionsTitle)]),
    ].filter((item): item is ReactElement => item !== null);
    trailing = [explorerToggle];
  }
  if (!hasVerticalBar) {
    return <VerticalBarRail leading={leading}>{trailing}</VerticalBarRail>;
  }
  const gap = sidebarOpen || explorerOpen ? [toolbarGroupBreak("panel-gap")] : [];
  return <VerticalBarRail>{[...leading, ...gap, ...trailing]}</VerticalBarRail>;
}

const ThemedRailItems = withUnistyles(RailItems);

/**
 * The bar across the top in portrait: the sidebar's buttons at the leading end (its toggle, search,
 * + and a ⋯ with its footer's, over the sidebar while it's pinned there), the workspace's at the
 * trailing end, the same
 * with the sidebar open or closed: Archive, Snooze, Rename and a ⋯ with the rest. Over the sidebar's
 * width that end fits four buttons, so a file's back button moves Rename into the ⋯ while the
 * sidebar is open, and the explorer's toggle only joins them, as a group of its own, once it's
 * closed.
 */
function topBarItems(input: {
  sidebarItems: ReactElement[];
  sidebarUnderBar: boolean;
  backButton: ReactElement | null;
  actionsMenu: WorkspaceHeaderMenuNodes | null;
  tabsMenu: ReactElement;
  gitMenu: ReactElement | null;
  actionsTitle: string;
  snoozeTitle: string;
  explorer: { label: string; toggle: () => void };
  explorerToggle: ReactElement;
}): { leading: ReactElement[]; trailing: ReactElement[] } {
  const { backButton, actionsMenu } = input;
  const renameInMenu = backButton !== null && input.sidebarUnderBar;
  const bar = actionsMenu?.barActions ?? null;
  const buttons = bar
    ? workspaceBarButtons(bar, { renameInMenu, snoozeTitle: input.snoozeTitle })
    : [];
  const more = (
    <Stack.Toolbar.Menu
      key="workspace-actions"
      icon={actionsMenu?.needsAttention ? "exclamationmark.circle" : "ellipsis"}
      title={input.actionsTitle}
    >
      {input.tabsMenu}
      {input.gitMenu}
      {bar && renameInMenu ? (
        <Stack.Toolbar.MenuAction icon="pencil" onPress={bar.rename.run}>
          {bar.rename.label}
        </Stack.Toolbar.MenuAction>
      ) : null}
      <Stack.Toolbar.Menu inline>{toolbarMenuItems(actionsMenu?.menu ?? null)}</Stack.Toolbar.Menu>
      {input.sidebarUnderBar ? (
        <Stack.Toolbar.Menu inline>
          <Stack.Toolbar.MenuAction icon="sidebar.trailing" onPress={input.explorer.toggle}>
            {input.explorer.label}
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      ) : null}
    </Stack.Toolbar.Menu>
  );
  // With the sidebar closed there's room for the explorer's toggle, as a group of its own.
  const explorer = input.sidebarUnderBar
    ? []
    : [toolbarGroupBreak("explorer-gap"), input.explorerToggle];
  return {
    leading: input.sidebarItems,
    trailing: [...(backButton ? [backButton] : []), ...buttons, more, ...explorer],
  };
}

/** Archive, Snooze and Rename as the bar's own buttons, which the workspace ⋯ then leaves out. */
function workspaceBarButtons(
  bar: WorkspaceHeaderBarActions,
  { renameInMenu, snoozeTitle }: { renameInMenu: boolean; snoozeTitle: string },
): ReactElement[] {
  const buttons = [
    <Stack.Toolbar.Button
      key="archive"
      icon="archivebox"
      disabled={bar.archive.pending}
      onPress={bar.archive.run}
    >
      {bar.archive.label}
    </Stack.Toolbar.Button>,
  ];
  if (bar.snooze) {
    buttons.push(
      <Stack.Toolbar.Menu key="snooze" icon="alarm" title={snoozeTitle}>
        {toolbarMenuItems(bar.snooze)}
      </Stack.Toolbar.Menu>,
    );
  }
  if (!renameInMenu) {
    buttons.push(
      <Stack.Toolbar.Button key="rename" icon="pencil" onPress={bar.rename.run}>
        {bar.rename.label}
      </Stack.Toolbar.Button>,
    );
  }
  return buttons;
}

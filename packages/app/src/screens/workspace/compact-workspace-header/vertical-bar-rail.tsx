import { Stack } from "expo-router";
import {
  type ComponentType,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { withUnistyles } from "react-native-unistyles";
import type { SFSymbol } from "sf-symbols-typescript";
import { useIsCompactFormFactor } from "@/constants/layout";
import {
  getFallbackTabOptionLabel,
  type MobileWorkspaceTabSwitcherProps,
  useWorkspaceTabFallbackLabels,
  useWorkspaceTabMenuLabels,
} from "./tab-switcher";
import { buildWorkspaceTabMenuEntries } from "@/screens/workspace/workspace-tab-menu";
import {
  type WorkspaceTabPresentation,
  WorkspaceTabPresentationResolver,
} from "@/screens/workspace/workspace-tab-presentation";
import { WorkspaceTabMenuItems } from "@/screens/workspace/workspace-tab-trailing-accessory";
import { useFileTabMenu } from "@/screens/workspace/use-file-tab-menu";
import { useFilePanelOpenWithMenu } from "@/file-panels";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import { usePanelStore } from "@/stores/panel-store";
import type { Theme } from "@/styles/theme";
import type { SidebarStateBucket } from "@/utils/sidebar-agent-state";
import { getStatusDotColor } from "@/utils/status-dot-color";
import { badgedSvgMenuIcon, svgMenuIcon } from "@/vertical-bar/menu-icon";
import type { MenuIconSource } from "@/vertical-bar/menu-icon-source";
import { VerticalBarRail } from "@/vertical-bar/rail";
import { TAB_KIND_SYMBOLS } from "./tab-kind-symbols";
import { ExplorerNewTabMenuSource, useExplorerRailItems } from "./explorer-rail-items";
import { HeadlessNativeMenu, type NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
import { useIsSidebarOpen, useSidebarRailItems } from "@/vertical-bar/sidebar-rail";
import {
  WorkspaceHeaderMenuSource,
  type WorkspaceHeaderMenuMobileProps,
  type WorkspaceHeaderMenuNodes,
} from "@/screens/workspace/workspace-header-menu";
import { toolbarMenuItems, workspaceActionsToolbarMenu } from "@/vertical-bar/toolbar-menu";
import { iconComponentToSvgMarkup } from "@/vertical-bar/svg-markup";
import { GitActionsSource, gitActionsToolbarMenu } from "@/vertical-bar/git-menu";
import { useWorkspaceHeaderEntry } from "@/screens/workspace/workspace-header-menu";

export interface WorkspaceVerticalBarRailProps extends MobileWorkspaceTabSwitcherProps {
  explorerLabel: string;
  /** The explorer is open over the workspace, so the bar shows its controls instead. */
  explorerOpen: boolean;
  onToggleExplorer: () => void;
  workspaceMenu: WorkspaceHeaderMenuMobileProps;
}

export interface RailColors {
  /** Logos with a status dot keep their own colors, so they're drawn in the text color. */
  logo: string;
  status: Partial<Record<SidebarStateBucket, string>>;
}

const STATUS_BUCKETS: SidebarStateBucket[] = [
  "needs_input",
  "failed",
  "running",
  "attention",
  "done",
];

export const railColorMapping = (theme: Theme) => {
  const status: RailColors["status"] = {};
  for (const bucket of STATUS_BUCKETS) {
    const color = getStatusDotColor({ theme, bucket });
    if (color) status[bucket] = color;
  }
  return { colors: { logo: theme.colors.foreground, status } };
};

const STATUS_LABEL_KEYS: Record<SidebarStateBucket, string> = {
  needs_input: "sidebar.statusBucket.needsInput",
  failed: "sidebar.statusBucket.failed",
  running: "sidebar.statusBucket.working",
  attention: "sidebar.statusBucket.readyToReview",
  done: "sidebar.statusBucket.done",
};

/**
 * The workspace's actions in the system's vertical bar, on screens that have one (the iPhone Duo):
 * the sidebar, a native tabs menu, git, the ⋯ and the explorer, as the inner screen's bar has. They replace the compact header's buttons.
 */
export function WorkspaceVerticalBarRail(props: WorkspaceVerticalBarRailProps) {
  const [actionsMenu, setActionsMenu] = useState<WorkspaceHeaderMenuNodes | null>(null);
  const [explorerNewTabMenu, setExplorerNewTabMenu] = useState<NativeMenuSnapshot | null>(null);
  const [presentations, tabPresentationsSource, activeTabMenu] = useTabPresentations(props);
  const workspaceDirectory = useWorkspaceHeaderEntry(
    props.workspaceMenu.serverId,
    props.workspaceMenu.workspaceId,
  )?.workspaceDirectory;
  const railProps = {
    ...props,
    presentations,
    activeTabMenu,
    actionsMenu,
    explorerNewTabMenu,
    uniProps: railColorMapping,
  };

  return (
    <>
      {tabPresentationsSource}
      <WorkspaceHeaderMenuSource props={props.workspaceMenu} onChange={setActionsMenu} />
      <ExplorerNewTabMenuSource
        serverId={props.normalizedServerId}
        onChange={setExplorerNewTabMenu}
      />
      {workspaceDirectory ? (
        <GitActionsSource serverId={props.normalizedServerId} cwd={workspaceDirectory}>
          {(gitMenu) => <ThemedRailItems {...railProps} gitMenu={gitMenu} />}
        </GitActionsSource>
      ) : (
        <ThemedRailItems {...railProps} gitMenu={null} />
      )}
    </>
  );
}

export type TabPresentations = ReadonlyMap<string, WorkspaceTabPresentation>;

/**
 * Each tab's presentation (label, icon, status) and the active tab's collected native menu for the
 * system's toolbar. Render the returned element; it resolves them and reports them up.
 */
export function useTabPresentations(
  props: MobileWorkspaceTabSwitcherProps,
): [TabPresentations, ReactElement, NativeMenuSnapshot | null] {
  const [presentations, setPresentations] = useState<TabPresentations>(() => new Map());
  const [activeTabMenu, setActiveTabMenu] = useState<NativeMenuSnapshot | null>(null);
  const reportPresentation = useCallback((presentation: WorkspaceTabPresentation) => {
    setPresentations((current) => {
      if (current.get(presentation.key) === presentation) return current;
      const next = new Map(current);
      next.set(presentation.key, presentation);
      return next;
    });
  }, []);
  const activeTabIndex = props.tabs.findIndex((tab) => tab.key === props.activeTabKey);
  const activeTab = activeTabIndex >= 0 ? props.tabs[activeTabIndex] : null;
  const source = (
    <>
      {props.tabs.map((tab) => (
        <WorkspaceTabPresentationResolver
          key={tab.key}
          tab={tab}
          serverId={props.normalizedServerId}
          workspaceId={props.normalizedWorkspaceId}
        >
          {(presentation) => (
            <PresentationReporter presentation={presentation} onReport={reportPresentation} />
          )}
        </WorkspaceTabPresentationResolver>
      ))}
      {activeTab ? (
        <ActiveTabMenuSource
          key={activeTab.key}
          props={props}
          tab={activeTab}
          index={activeTabIndex}
          onChange={setActiveTabMenu}
        />
      ) : null}
    </>
  );
  return [presentations, source, activeTab ? activeTabMenu : null];
}

/** Collects the active tab's menu rows (including file actions and Open with…) for the native toolbar. */
function ActiveTabMenuSource({
  props,
  tab,
  index,
  onChange,
}: {
  props: MobileWorkspaceTabSwitcherProps;
  tab: WorkspaceTabDescriptor;
  index: number;
  onChange: (snapshot: NativeMenuSnapshot) => void;
}) {
  const menuLabels = useWorkspaceTabMenuLabels();
  const menuTestIDBase = `workspace-rail-tab-menu-${tab.tabId}`;
  const openWith = useFilePanelOpenWithMenu(
    {
      serverId: props.normalizedServerId,
      workspaceId: props.normalizedWorkspaceId,
      tabId: tab.tabId,
    },
    menuTestIDBase,
  );
  const fileMenu = useFileTabMenu({
    serverId: props.normalizedServerId,
    workspaceId: props.normalizedWorkspaceId,
    tab,
    testIDBase: menuTestIDBase,
  });
  const menuEntries = useMemo(
    () =>
      buildWorkspaceTabMenuEntries({
        surface: "mobile",
        tab,
        index,
        tabCount: props.tabs.length,
        menuTestIDBase,
        onCopyResumeCommand: props.onCopyResumeCommand,
        onCopyAgentId: props.onCopyAgentId,
        onCopyTerminalId: props.onCopyTerminalId,
        onReloadAgent: props.onReloadAgent,
        onRenameTab: props.onRenameTab,
        onCloseTab: props.onCloseTab,
        onCloseTabsBefore: props.onCloseTabsAbove,
        onCloseTabsAfter: props.onCloseTabsBelow,
        onCloseOtherTabs: props.onCloseOtherTabs,
        labels: menuLabels,
      }),
    [
      index,
      menuLabels,
      menuTestIDBase,
      props.onCloseOtherTabs,
      props.onCloseTab,
      props.onCloseTabsAbove,
      props.onCloseTabsBelow,
      props.onCopyAgentId,
      props.onCopyResumeCommand,
      props.onCopyTerminalId,
      props.onReloadAgent,
      props.onRenameTab,
      props.tabs.length,
      tab,
    ],
  );
  return (
    <HeadlessNativeMenu pages={openWith.pages} onChange={onChange}>
      <WorkspaceTabMenuItems menuEntries={menuEntries} openWith={openWith} fileMenu={fileMenu} />
    </HeadlessNativeMenu>
  );
}

/** Native menu items are props, so each tab's presentation hook reports its result up. */
function PresentationReporter({
  presentation,
  onReport,
}: {
  presentation: WorkspaceTabPresentation;
  onReport: (presentation: WorkspaceTabPresentation) => void;
}) {
  useEffect(() => onReport(presentation), [onReport, presentation]);
  return null;
}

function RailItems({
  presentations,
  activeTabMenu,
  actionsMenu,
  explorerNewTabMenu,
  gitMenu,
  colors,
  ...props
}: WorkspaceVerticalBarRailProps & {
  presentations: ReadonlyMap<string, WorkspaceTabPresentation>;
  activeTabMenu: NativeMenuSnapshot | null;
  actionsMenu: WorkspaceHeaderMenuNodes | null;
  gitMenu: NativeMenuSnapshot | null;
  explorerNewTabMenu: NativeMenuSnapshot | null;
  colors: RailColors;
}): ReactElement {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const toggleAgentList = usePanelStore((state) => state.toggleAgentListForLayout);
  const sidebarOpen = useIsSidebarOpen();
  const tabsMenu = useTabsToolbarMenu(props, presentations, colors, activeTabMenu);
  const sidebarItems = useSidebarRailItems();
  const explorerItems = useExplorerRailItems({
    closeLabel: props.explorerLabel,
    onClose: props.onToggleExplorer,
    newTabMenu: explorerNewTabMenu,
  });
  const handleToggleSidebar = useCallback(
    () => toggleAgentList({ isCompact }),
    [isCompact, toggleAgentList],
  );

  // Each state is one keyed list, and the toggles keep their keys across states, so the bar keeps
  // their buttons (and their highlight) instead of fading new ones in.
  if (sidebarOpen) return <VerticalBarRail>{sidebarItems}</VerticalBarRail>;
  if (props.explorerOpen) return <VerticalBarRail>{explorerItems}</VerticalBarRail>;
  return (
    <VerticalBarRail>
      {[
        <Stack.Toolbar.Button
          key="sidebar-toggle"
          icon="sidebar.leading"
          onPress={handleToggleSidebar}
        >
          {t("shell.menu.toggleSidebar")}
        </Stack.Toolbar.Button>,
        tabsMenu,
        gitActionsToolbarMenu({
          key: "git",
          title: t("workspace.git.actions.menuTitle"),
          menu: gitMenu,
        }),
        workspaceActionsToolbarMenu(actionsMenu, t("workspace.header.actions.workspaceActions")),
        <Stack.Toolbar.Button
          key="explorer-toggle"
          icon="sidebar.trailing"
          onPress={props.onToggleExplorer}
        >
          {props.explorerLabel}
        </Stack.Toolbar.Button>,
      ]}
    </VerticalBarRail>
  );
}

const ThemedRailItems = withUnistyles(RailItems);

/**
 * The workspace's tabs as the toolbar's tabs menu: each tab with its icon and status, the tab on
 * screen opening into its own actions, then new agent and new terminal. Shared by the phone's
 * rail and the wide rail.
 */
export function useTabsToolbarMenu(
  props: MobileWorkspaceTabSwitcherProps,
  presentations: TabPresentations,
  colors: Pick<RailColors, "logo" | "status">,
  activeTabMenu: NativeMenuSnapshot | null,
): ReactElement {
  const { t } = useTranslation();
  const fallbackLabels = useWorkspaceTabFallbackLabels();
  // The badge is a notification, as Apple's guidelines use badges: other tabs that want you,
  // because they need input or are ready to review.
  let waitingTabCount = 0;
  for (const tab of props.tabs) {
    const bucket = presentations.get(tab.key)?.statusBucket;
    if (tab.key !== props.activeTabKey && (bucket === "needs_input" || bucket === "attention")) {
      waitingTabCount += 1;
    }
  }
  const { tabs, onSelectSwitcherTab } = props;
  const selectHandlers = useMemo(
    () => new Map(tabs.map((tab) => [tab.key, () => onSelectSwitcherTab(tab.key)])),
    [onSelectSwitcherTab, tabs],
  );
  const tabItems = props.tabs.map((tab) => {
    const presentation = presentations.get(tab.key);
    const label = presentation?.label || getFallbackTabOptionLabel(tab, fallbackLabels);
    const icon = resolveTabIcon(tab, presentation, colors);
    const status = presentation?.statusBucket;
    const subtitle = [status ? t(STATUS_LABEL_KEYS[status]) : null, presentation?.subtitle]
      .filter(Boolean)
      .join(" · ");
    if (tab.key !== props.activeTabKey) {
      return (
        <Stack.Toolbar.MenuAction
          key={tab.key}
          icon={icon.source}
          iconRenderingMode={icon.mode}
          subtitle={subtitle || undefined}
          onPress={selectHandlers.get(tab.key)}
        >
          {label}
        </Stack.Toolbar.MenuAction>
      );
    }
    // The tab on screen opens into its own actions collected from the shared tab menu.
    return (
      <Stack.Toolbar.Menu
        key={tab.key}
        title={label}
        icon={icon.source}
        iconRenderingMode={icon.mode}
      >
        {toolbarMenuItems(activeTabMenu)}
      </Stack.Toolbar.Menu>
    );
  });

  return (
    <Stack.Toolbar.Menu
      key="tabs"
      icon="square.on.square"
      title={t("workspace.tabs.switcher.title")}
    >
      {waitingTabCount > 0 ? (
        <Stack.Toolbar.Badge>{String(waitingTabCount)}</Stack.Toolbar.Badge>
      ) : null}
      <Stack.Toolbar.Menu inline>{tabItems}</Stack.Toolbar.Menu>
      <Stack.Toolbar.Menu inline>
        <Stack.Toolbar.MenuAction icon="square.and.pencil" onPress={props.onCreateDraftTab}>
          {t("workspace.header.actions.newAgent")}
        </Stack.Toolbar.MenuAction>
        <Stack.Toolbar.MenuAction
          icon="apple.terminal"
          disabled={props.createTerminalDisabled}
          onPress={props.onCreateTerminal}
        >
          {t("workspace.header.actions.newTerminal")}
        </Stack.Toolbar.MenuAction>
      </Stack.Toolbar.Menu>
    </Stack.Toolbar.Menu>
  );
}

/** Agent tabs show their provider's logo with the status dot the tab strip shows. */
function resolveTabIcon(
  tab: WorkspaceTabDescriptor,
  presentation: WorkspaceTabPresentation | undefined,
  colors: Pick<RailColors, "logo" | "status">,
): { source: SFSymbol | MenuIconSource; mode: "template" | "original" } {
  const fallback = { source: TAB_KIND_SYMBOLS[tab.kind], mode: "template" as const };
  if (!presentation || (tab.kind !== "agent" && tab.kind !== "provider_subagent")) {
    return fallback;
  }
  const Icon = presentation.icon as ComponentType<{ size: number; color: string }>;
  const markup = iconComponentToSvgMarkup(Icon, colors.logo);
  if (!markup) return fallback;
  const dot = presentation.statusBucket ? colors.status[presentation.statusBucket] : undefined;
  const source = dot ? badgedSvgMenuIcon(markup, dot) : svgMenuIcon(markup);
  if (!source) return fallback;
  return { source, mode: dot ? "original" : "template" };
}

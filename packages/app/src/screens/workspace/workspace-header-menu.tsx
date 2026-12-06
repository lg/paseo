import type { WorkspaceCompactHeaderActions } from "./adaptive-workspace-chrome";
import React, { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { Ellipsis, Import as ImportIcon, Settings } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  extraMutedIconColorMapping,
  iconButtonChromeGlyphSize,
  iconButtonChromeStyle,
  useIconButtonChromeStyle,
} from "@/components/ui/icon-button-chrome";
import type { Theme } from "@/styles/theme";
import {
  useWorkspaceScriptsMenuPages,
  type UseWorkspaceScriptsMenuPagesInput,
} from "@/screens/workspace/scripts";
import { usePluginWorkspaceMenu } from "@/plugins";
import { HeadlessNativeMenu, type NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
import { SnoozeMenuSubTrigger } from "@/workspace/snooze-menu";
import { WorkspaceTabLaunchGroupItems } from "@/screens/workspace/workspace-new-tab-menu";
import { useWorkspaceTabLaunchCatalog } from "@/workspace-tabs/launcher";
import {
  SidebarWorkspaceMenuItems,
  useWorkspaceMenuPages,
} from "@/components/sidebar/sidebar-workspace-menu";
import {
  useSidebarWorkspaceMenuActions,
  type SidebarWorkspaceMenuActions,
} from "@/components/sidebar/use-sidebar-workspace-menu-actions";
import {
  createSidebarWorkspaceEntry,
  type SidebarWorkspaceEntry,
} from "@/hooks/use-sidebar-workspaces-list";
import { useSidebarWorkspacePinController } from "@/hooks/use-sidebar-workspace-pin";
import { useHostFeature } from "@/runtime/host-features";
import { useWorkspace } from "@/stores/session-store-hooks";
import type { WorkspaceLabelTarget } from "@/workspace-labels/picker";

const ThemedEllipsis = withUnistyles(Ellipsis);
const ThemedImport = withUnistyles(ImportIcon);
const ThemedSettings = withUnistyles(Settings);

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const MENU_IMPORT_ICON = <ThemedImport size={16} uniProps={mutedColorMapping} />;
const MENU_SETTINGS_ICON = <ThemedSettings size={16} uniProps={mutedColorMapping} />;

/** Built-in tabs that live in the compact tab switcher footer or Explorer rather than this menu. */
const COMPACT_HEADER_EXCLUDED_LAUNCH_IDS: ReadonlySet<string> = new Set([
  "agent",
  "terminal",
  "changes",
  "diff",
  "files",
  "pull-request",
]);
function WorkspaceHeaderMenuTriggerIcon() {
  return (
    <ThemedEllipsis
      size={iconButtonChromeGlyphSize("large")}
      uniProps={extraMutedIconColorMapping}
    />
  );
}

/** The ⋯ with a dot on it, for when something inside the menu needs looking at. */
function WorkspaceHeaderMenuAttentionTriggerIcon() {
  return (
    <View>
      <WorkspaceHeaderMenuTriggerIcon />
      <View style={styles.attentionDot} testID="workspace-header-menu-attention" />
    </View>
  );
}

/**
 * The compact header buttons draw at 32pt, under the 44pt touch minimum, and sit flush against
 * each other — so the slop can only grow vertically. Widening it would put two buttons' slop over
 * the same pixels, which is a worse miss than a small target.
 */
const COMPACT_HEADER_BUTTON_HIT_SLOP = { top: 8, bottom: 8 } as const;

/**
 * Actions that belong to the workspace itself rather than to a tab. Both header menus render them,
 * from the same callbacks, so the two surfaces can't drift.
 */
export interface WorkspaceHeaderWorkspaceActions {
  serverId: string;
  workspaceId: string;
  showWorkspaceSetup: boolean;
  importAgentDisabled: boolean;
  onOpenImportSheet: () => void;
  onOpenSetupTab: () => void;
}

export function useWorkspaceHeaderEntry(serverId: string, workspaceId: string) {
  const descriptor = useWorkspace(serverId, workspaceId);
  return useMemo(
    () => (descriptor ? createSidebarWorkspaceEntry({ serverId, workspace: descriptor }) : null),
    [descriptor, serverId],
  );
}

/**
 * The sidebar row's menu for the workspace on screen: archive, delete, rename, labels and the rest.
 * Called from the menu itself, not its content, because the content unmounts when the menu closes
 * and the rename dialog and archive confirmation outlive it.
 */
export function useWorkspaceHeaderSidebarMenu(workspace: SidebarWorkspaceEntry) {
  const supportsPinning = useHostFeature(workspace.serverId, "workspacePinning");
  const togglePin = useSidebarWorkspacePinController();
  const { actions, renameModal } = useSidebarWorkspaceMenuActions({
    workspace,
    selected: true,
    onToggleWorkspacePin: supportsPinning ? togglePin : undefined,
    renameSurface: "dialog",
  });
  const labelTarget = useMemo<WorkspaceLabelTarget>(
    () => ({
      serverId: workspace.serverId,
      workspaceId: workspace.workspaceId,
      labels: workspace.labels ?? [],
    }),
    [workspace.serverId, workspace.workspaceId, workspace.labels],
  );
  const menuPages = useWorkspaceMenuPages(labelTarget, actions.snoozeMenu);
  return { actions, renameModal, menuPages };
}

/**
 * The workspace's own rows in the sidebar row menu's order, with this screen's extra rows (the
 * compact menu's launches, import and setup) as a group of their own just above Delete.
 */
function WorkspaceHeaderWorkspaceActionItems({
  workspace,
  sidebarActions,
  showWorkspaceSetup,
  importAgentDisabled,
  onOpenImportSheet,
  onOpenSetupTab,
  extraRows,
  actionsInBar = false,
}: Omit<WorkspaceHeaderWorkspaceActions, "serverId" | "workspaceId"> & {
  workspace: SidebarWorkspaceEntry;
  sidebarActions: SidebarWorkspaceMenuActions;
  extraRows?: React.ReactNode;
  /** The surface shows Archive, Snooze and Rename as buttons of their own. */
  actionsInBar?: boolean;
}) {
  const { t } = useTranslation();
  const beforeDelete = (
    <>
      {extraRows}
      <DropdownMenuItem
        testID="workspace-header-import-agent"
        leading={MENU_IMPORT_ICON}
        disabled={importAgentDisabled}
        onSelect={onOpenImportSheet}
      >
        {t("workspace.header.actions.importSession")}
      </DropdownMenuItem>
      {showWorkspaceSetup ? (
        <DropdownMenuItem
          testID="workspace-header-show-setup"
          leading={MENU_SETTINGS_ICON}
          onSelect={onOpenSetupTab}
        >
          {t("workspace.header.actions.showSetup")}
        </DropdownMenuItem>
      ) : null}
    </>
  );
  return (
    <SidebarWorkspaceMenuItems
      surface="dropdown"
      workspaceKey={workspace.workspaceKey}
      serverId={workspace.serverId}
      workspaceId={workspace.workspaceId}
      workspaceLabels={workspace.labels}
      openInFileManagerPath={workspace.workspaceDirectory}
      beforeDelete={beforeDelete}
      {...sidebarActions}
      onArchive={actionsInBar ? undefined : sidebarActions.onArchive}
      snoozeMenu={actionsInBar ? null : sidebarActions.snoozeMenu}
      onRename={actionsInBar ? undefined : sidebarActions.onRename}
    />
  );
}

function workspaceHeaderMenuButtonStyle({
  hovered,
  pressed,
  open,
}: {
  hovered: boolean;
  pressed: boolean;
  open: boolean;
}) {
  return iconButtonChromeStyle({ size: "large", state: { hovered, pressed, open } });
}

/**
 * Wide layouts make tabs from the tab strip's `+` menu, so this one carries workspace actions only.
 */
export function WorkspaceHeaderMenuDesktop(props: WorkspaceHeaderWorkspaceActions) {
  const workspace = useWorkspaceHeaderEntry(props.serverId, props.workspaceId);
  return workspace ? <WorkspaceHeaderMenuDesktopContent {...props} workspace={workspace} /> : null;
}

function WorkspaceHeaderMenuDesktopContent({
  serverId: _serverId,
  workspaceId: _workspaceId,
  workspace,
  ...workspaceActions
}: WorkspaceHeaderWorkspaceActions & { workspace: SidebarWorkspaceEntry }) {
  const { t } = useTranslation();
  const { actions, renameModal, menuPages } = useWorkspaceHeaderSidebarMenu(workspace);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          testID="workspace-header-menu-trigger"
          style={workspaceHeaderMenuButtonStyle}
          accessibilityRole="button"
          accessibilityLabel={t("workspace.header.actions.workspaceActions")}
        >
          <WorkspaceHeaderMenuTriggerIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          width={260}
          testID="workspace-header-menu"
          pages={menuPages}
        >
          <WorkspaceHeaderWorkspaceActionItems
            {...workspaceActions}
            workspace={workspace}
            sidebarActions={actions}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      {renameModal}
    </>
  );
}

export interface WorkspaceHeaderMenuMobileProps extends WorkspaceHeaderWorkspaceActions {
  pane?: WorkspaceCompactHeaderActions["pane"];
  onExitFocusMode?: () => void;
  scripts: UseWorkspaceScriptsMenuPagesInput;
}

/**
 * Compact layouts have no tab strip. New agent and New terminal sit in the tab switcher's footer;
 * the remaining launches from the shared tab launch catalog (browser, plugin workspace panels,
 * terminal profiles) stay here alongside the workspace actions.
 *
 * The header has no room for a scripts button either, so scripts are a page of this menu, and the
 * ⋯ carries a dot while a running service is unhealthy. Plugin header buttons are rows here for the
 * same reason.
 */
export function WorkspaceHeaderMenuMobile(props: WorkspaceHeaderMenuMobileProps) {
  const workspace = useWorkspaceHeaderEntry(props.serverId, props.workspaceId);
  return workspace ? <WorkspaceHeaderMenuMobileContent {...props} workspace={workspace} /> : null;
}

function WorkspaceHeaderPaneRows({
  pane,
  onExitFocusMode,
}: {
  pane?: WorkspaceHeaderMenuMobileProps["pane"];
  onExitFocusMode?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {onExitFocusMode ? (
        <DropdownMenuItem onSelect={onExitFocusMode}>
          {t("workspace.tabs.actions.exitFocusMode")}
        </DropdownMenuItem>
      ) : null}
      {pane?.splitRight ? (
        <DropdownMenuItem onSelect={pane.splitRight}>
          {t("workspace.tabs.actions.splitRight")}
        </DropdownMenuItem>
      ) : null}
      {pane?.splitDown ? (
        <DropdownMenuItem onSelect={pane.splitDown}>
          {t("workspace.tabs.actions.splitDown")}
        </DropdownMenuItem>
      ) : null}
      {pane?.toggleMaximized ? (
        <DropdownMenuItem onSelect={pane.toggleMaximized}>
          {t(
            pane.maximized
              ? "workspace.tabs.actions.restorePane"
              : "workspace.tabs.actions.maximizePane",
          )}
        </DropdownMenuItem>
      ) : null}
    </>
  );
}

/** The compact header menu's rows and pages, for its dropdown and for the vertical bar's menu. */
function useWorkspaceHeaderMenuContent({
  serverId,
  workspaceId,
  workspace,
  scripts,
  pane,
  onExitFocusMode,
  actionsInBar,
  ...workspaceActions
}: WorkspaceHeaderMenuMobileProps & { workspace: SidebarWorkspaceEntry; actionsInBar?: boolean }) {
  const paneId = pane?.id;
  const { t } = useTranslation();
  const launchGroups = useWorkspaceTabLaunchCatalog({
    serverId,
    purpose: "primary",
    host: "main",
    surface: "menu",
    excludeIds: COMPACT_HEADER_EXCLUDED_LAUNCH_IDS,
  });
  const scriptsMenu = useWorkspaceScriptsMenuPages(scripts);
  const pluginMenu = usePluginWorkspaceMenu(serverId, workspaceId);
  const sidebarMenu = useWorkspaceHeaderSidebarMenu(workspace);
  const pages = useMemo(
    () => [...scriptsMenu.pages, ...pluginMenu.pages, ...sidebarMenu.menuPages],
    [scriptsMenu.pages, pluginMenu.pages, sidebarMenu.menuPages],
  );

  // Plugin rows close with their own separator; separate launches from rows above them otherwise.
  const hasBeforeLaunches = Boolean(
    onExitFocusMode ||
    pane?.splitRight ||
    pane?.splitDown ||
    pane?.toggleMaximized ||
    scriptsMenu.trigger,
  );
  const needsSeparatorBeforeLaunches =
    launchGroups.length > 0 && hasBeforeLaunches && pluginMenu.rows.length === 0;

  // The launches go in the workspace rows' extra group, above Delete, each sub-group closing
  // with its own separator.
  const extraRows = (
    <>
      <WorkspaceHeaderPaneRows pane={pane} onExitFocusMode={onExitFocusMode} />
      {scriptsMenu.trigger}
      {pluginMenu.rows}
      {pluginMenu.rows.length > 0 ? <DropdownMenuSeparator /> : null}
      {needsSeparatorBeforeLaunches ? <DropdownMenuSeparator /> : null}
      <WorkspaceTabLaunchGroupItems groups={launchGroups} paneId={paneId} />
      {launchGroups.length > 0 ? <DropdownMenuSeparator /> : null}
    </>
  );
  const rows = (
    <WorkspaceHeaderWorkspaceActionItems
      {...workspaceActions}
      workspace={workspace}
      sidebarActions={sidebarMenu.actions}
      extraRows={extraRows}
      actionsInBar={actionsInBar}
    />
  );
  const { onArchive, archiveLabel, archiveStatus, onRename, snoozeMenu } = sidebarMenu.actions;
  const renameLabel = t("sidebar.workspace.actions.rename");
  const barActions = useMemo(
    () => ({
      archive: { label: archiveLabel, pending: archiveStatus === "pending", run: onArchive },
      rename: { label: renameLabel, run: onRename },
      canSnooze: snoozeMenu !== null,
    }),
    [archiveLabel, archiveStatus, onArchive, onRename, renameLabel, snoozeMenu],
  );
  return {
    rows,
    pages,
    barActions,
    needsAttention: scriptsMenu.needsAttention,
    renameModal: sidebarMenu.renameModal,
  };
}

function WorkspaceHeaderMenuMobileContent(
  props: WorkspaceHeaderMenuMobileProps & { workspace: SidebarWorkspaceEntry },
) {
  const { t } = useTranslation();
  const triggerStyle = useIconButtonChromeStyle({ size: "large" });
  const menu = useWorkspaceHeaderMenuContent(props);
  return (
    <>
      <DropdownMenu compactMode="sheet">
        <DropdownMenuTrigger
          testID="workspace-header-menu-trigger"
          style={triggerStyle}
          hitSlop={COMPACT_HEADER_BUTTON_HIT_SLOP}
          accessibilityRole="button"
          accessibilityLabel={
            menu.needsAttention
              ? t("workspace.header.actions.workspaceActionsUnhealthy")
              : t("workspace.header.actions.workspaceActions")
          }
        >
          {menu.needsAttention ? (
            <WorkspaceHeaderMenuAttentionTriggerIcon />
          ) : (
            <WorkspaceHeaderMenuTriggerIcon />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          width={260}
          testID="workspace-header-menu"
          pages={menu.pages}
          sheetTitle={t("workspace.header.actions.workspaceActions")}
        >
          {menu.rows}
        </DropdownMenuContent>
      </DropdownMenu>
      {menu.renameModal}
    </>
  );
}

export interface WorkspaceHeaderBarActions {
  archive: { label: string; pending: boolean; run: () => void };
  rename: { label: string; run: () => void };
  /** The snooze times, or null where the workspace can't snooze. */
  snooze: NativeMenuSnapshot | null;
}

/** The compact header menu's rows for a surface that draws menus itself, such as the vertical bar. */
export interface WorkspaceHeaderMenuNodes {
  menu: NativeMenuSnapshot | null;
  /** The actions a surface shows as buttons of its own, which `actionsInBar` leaves out of `menu`. */
  barActions: WorkspaceHeaderBarActions | null;
  /** A running service reports unhealthy, so whatever opens the menu should say so. */
  needsAttention: boolean;
}

/**
 * The compact header menu as nodes for the vertical bar's native menu: the same rows as the
 * header's dropdown, collected without a trigger. Renders the rename dialog its rows open.
 */
export function WorkspaceHeaderMenuSource({
  props,
  actionsInBar,
  onChange,
}: {
  props: WorkspaceHeaderMenuMobileProps;
  /** Leaves Archive, Snooze and Rename out of the menu, for a bar that shows them as buttons. */
  actionsInBar?: boolean;
  onChange: (nodes: WorkspaceHeaderMenuNodes) => void;
}) {
  const workspace = useWorkspaceHeaderEntry(props.serverId, props.workspaceId);
  return workspace ? (
    <WorkspaceHeaderMenuSourceContent
      props={props}
      workspace={workspace}
      actionsInBar={actionsInBar}
      onChange={onChange}
    />
  ) : null;
}

function WorkspaceHeaderMenuSourceContent({
  props,
  workspace,
  actionsInBar,
  onChange,
}: {
  props: WorkspaceHeaderMenuMobileProps;
  workspace: SidebarWorkspaceEntry;
  actionsInBar?: boolean;
  onChange: (nodes: WorkspaceHeaderMenuNodes) => void;
}) {
  const { t } = useTranslation();
  const content = useWorkspaceHeaderMenuContent({ ...props, workspace, actionsInBar });
  const { needsAttention, barActions } = content;
  const [menu, setMenu] = useState<NativeMenuSnapshot | null>(null);
  const [snoozeMenu, setSnoozeMenu] = useState<NativeMenuSnapshot | null>(null);
  useEffect(() => {
    // The snooze menu holds the Snooze row; the bar shows its times.
    const snoozeRow = snoozeMenu?.nodes[0];
    const snooze =
      barActions.canSnooze && snoozeMenu && snoozeRow
        ? { nodes: snoozeRow.children ?? [], select: snoozeMenu.select }
        : null;
    onChange({ menu, needsAttention, barActions: { ...barActions, snooze } });
  }, [barActions, menu, needsAttention, onChange, snoozeMenu]);
  return (
    <>
      <HeadlessNativeMenu pages={content.pages} onChange={setMenu}>
        {content.rows}
      </HeadlessNativeMenu>
      {actionsInBar && barActions.canSnooze ? (
        <HeadlessNativeMenu pages={content.pages} onChange={setSnoozeMenu}>
          <SnoozeMenuSubTrigger label={t("workspaceSnooze.title")} testID="workspace-bar-snooze" />
        </HeadlessNativeMenu>
      ) : null}
      {content.renameModal}
    </>
  );
}

const ATTENTION_DOT_SIZE = 6;

const styles = StyleSheet.create((theme) => ({
  // Same red as the Scripts row's unhealthy ▶, so the dot and the row it leads to agree.
  attentionDot: {
    position: "absolute",
    top: -1,
    right: -2,
    width: ATTENTION_DOT_SIZE,
    height: ATTENTION_DOT_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.palette.red[500],
  },
}));

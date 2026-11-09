import type { WorkspaceCompactHeaderActions } from "./adaptive-workspace-chrome";
import React, { useCallback, useMemo } from "react";
import { View } from "react-native";
import { useRouter, type Href } from "expo-router";
import { useTranslation } from "react-i18next";
import { Ellipsis, Globe, Import as ImportIcon, Settings } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { TerminalProfile } from "@getpaseo/protocol/messages";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  extraMutedIconColorMapping,
  iconButtonChromeGlyphSize,
  iconButtonChromeStyle,
  useIconButtonChromeStyle,
} from "@/components/ui/icon-button-chrome";
import { TerminalProfileIcon } from "@/components/terminal-profile-icon";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import {
  getTerminalProfileIcon,
  resolveTerminalProfiles,
} from "@getpaseo/protocol/terminal-profiles";
import { buildSettingsHostSectionRoute } from "@/utils/host-routes";
import type { Theme } from "@/styles/theme";
import {
  useWorkspaceScriptsMenuPages,
  type UseWorkspaceScriptsMenuPagesInput,
} from "@/screens/workspace/scripts";
import { usePluginWorkspaceMenu } from "@/plugins";
import { providerMenuImage } from "@/components/provider-icons";
import { HeadlessNativeMenu, type NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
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
const ThemedGlobe = withUnistyles(Globe);
const ThemedImport = withUnistyles(ImportIcon);
const ThemedSettings = withUnistyles(Settings);

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const MENU_NEW_BROWSER_ICON = <ThemedGlobe size={16} uniProps={mutedColorMapping} />;
const MENU_IMPORT_ICON = <ThemedImport size={16} uniProps={mutedColorMapping} />;
const MENU_SETTINGS_ICON = <ThemedSettings size={16} uniProps={mutedColorMapping} />;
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
    canCopyBranchName: workspace.projectKind === "git",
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
  const menuPages = useWorkspaceMenuPages(labelTarget, actions.onSnooze);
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
}: Omit<WorkspaceHeaderWorkspaceActions, "serverId" | "workspaceId"> & {
  workspace: SidebarWorkspaceEntry;
  sidebarActions: SidebarWorkspaceMenuActions;
  extraRows?: React.ReactNode;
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

interface HeaderMenuProfileItemProps {
  profile: TerminalProfile;
  disabled: boolean;
  onCreateTerminalWithProfile: (profile: TerminalProfile) => void;
}

function HeaderMenuProfileItem({
  profile,
  disabled,
  onCreateTerminalWithProfile,
}: HeaderMenuProfileItemProps) {
  const handleSelect = useCallback(() => {
    onCreateTerminalWithProfile(profile);
  }, [onCreateTerminalWithProfile, profile]);

  const iconKey = getTerminalProfileIcon(profile);
  const leading = useMemo(
    () => (
      <View style={styles.headerMenuProfileIconWrapper}>
        <TerminalProfileIcon iconKey={iconKey} size={16} />
      </View>
    ),
    [iconKey],
  );

  return (
    <DropdownMenuItem
      leading={leading}
      nativeImage={iconKey ? providerMenuImage(iconKey) : undefined}
      systemImage={iconKey ? undefined : "apple.terminal"}
      disabled={disabled}
      onSelect={handleSelect}
    >
      {profile.name}
    </DropdownMenuItem>
  );
}

export interface WorkspaceHeaderMenuMobileProps extends WorkspaceHeaderWorkspaceActions {
  pane?: WorkspaceCompactHeaderActions["pane"];
  onExitFocusMode?: () => void;
  scripts: UseWorkspaceScriptsMenuPagesInput;
  showCreateBrowserTab: boolean;
  createTerminalDisabled: boolean;
  onCreateTerminalWithProfile: (profile: TerminalProfile, paneId?: string) => void;
  onCreateBrowser: (input?: { paneId?: string }) => void;
}

/**
 * Compact layouts have no tab strip. New agent and New terminal sit in the tab switcher's footer;
 * the rarer launches stay here alongside the workspace actions.
 *
 * The header has no room for a scripts button either, so scripts are a page of this menu, and the
 * ⋯ carries a dot while a running service is unhealthy. Plugin header buttons are rows here for the
 * same reason.
 */
export function WorkspaceHeaderMenuMobile(props: WorkspaceHeaderMenuMobileProps) {
  const workspace = useWorkspaceHeaderEntry(props.serverId, props.workspaceId);
  return workspace ? <WorkspaceHeaderMenuMobileContent {...props} workspace={workspace} /> : null;
}

/** The compact header menu's rows and pages, for its dropdown and for the vertical bar's menu. */
function useWorkspaceHeaderMenuContent({
  serverId,
  workspaceId,
  workspace,
  scripts,
  showCreateBrowserTab,
  createTerminalDisabled,
  onCreateTerminalWithProfile,
  onCreateBrowser,
  pane,
  onExitFocusMode,
  ...workspaceActions
}: WorkspaceHeaderMenuMobileProps & { workspace: SidebarWorkspaceEntry }) {
  const paneId = pane?.id;
  const handleCreateBrowser = useCallback(
    () => onCreateBrowser({ paneId }),
    [onCreateBrowser, paneId],
  );
  const handleCreateTerminalWithProfile = useCallback(
    (profile: TerminalProfile) => onCreateTerminalWithProfile(profile, paneId),
    [onCreateTerminalWithProfile, paneId],
  );
  const { t } = useTranslation();
  const router = useRouter();
  const { config } = useDaemonConfig(serverId);
  const profiles = useMemo(
    () => resolveTerminalProfiles(config?.terminalProfiles),
    [config?.terminalProfiles],
  );

  const handleEditProfiles = useCallback(() => {
    router.push(buildSettingsHostSectionRoute(serverId, "terminals") as Href);
  }, [serverId, router]);
  const scriptsMenu = useWorkspaceScriptsMenuPages(scripts);
  const pluginMenu = usePluginWorkspaceMenu(serverId, workspaceId);
  const sidebarMenu = useWorkspaceHeaderSidebarMenu(workspace);
  const pages = useMemo(
    () => [...scriptsMenu.pages, ...pluginMenu.pages, ...sidebarMenu.menuPages],
    [scriptsMenu.pages, pluginMenu.pages, sidebarMenu.menuPages],
  );

  // The plugin rows close with their own separator, so only rows below them need one here.
  const needsProfilesSeparator =
    showCreateBrowserTab || (scriptsMenu.trigger !== null && pluginMenu.rows.length === 0);

  // The launches go in the workspace rows' extra group, above Delete, each sub-group closing
  // with its own separator.
  const paneRows = (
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
  const extraRows = (
    <>
      {paneRows}
      {scriptsMenu.trigger}
      {pluginMenu.rows}
      {pluginMenu.rows.length > 0 ? <DropdownMenuSeparator /> : null}
      {showCreateBrowserTab ? (
        <DropdownMenuItem
          testID="workspace-header-new-browser"
          leading={MENU_NEW_BROWSER_ICON}
          onSelect={handleCreateBrowser}
        >
          {t("workspace.header.actions.newBrowser")}
        </DropdownMenuItem>
      ) : null}
      {needsProfilesSeparator ? <DropdownMenuSeparator /> : null}
      <DropdownMenuLabel>{t("workspace.tabs.actions.terminalProfilesMenu")}</DropdownMenuLabel>
      {profiles.map((profile) => (
        <HeaderMenuProfileItem
          key={profile.id}
          profile={profile}
          disabled={createTerminalDisabled}
          onCreateTerminalWithProfile={handleCreateTerminalWithProfile}
        />
      ))}
      <DropdownMenuItem
        testID="workspace-header-edit-terminal-profiles"
        systemImage="slider.horizontal.3"
        onSelect={handleEditProfiles}
      >
        {t("workspace.tabs.actions.editTerminalProfiles")}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  );
  const rows = (
    <WorkspaceHeaderWorkspaceActionItems
      {...workspaceActions}
      workspace={workspace}
      sidebarActions={sidebarMenu.actions}
      extraRows={extraRows}
    />
  );
  return {
    rows,
    pages,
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

/** The compact header menu's rows for a surface that draws menus itself, such as the vertical bar. */
export interface WorkspaceHeaderMenuNodes {
  menu: NativeMenuSnapshot | null;
  /** A running service reports unhealthy, so whatever opens the menu should say so. */
  needsAttention: boolean;
}

/**
 * The compact header menu as nodes for the vertical bar's native menu: the same rows as the
 * header's dropdown, collected without a trigger. Renders the rename dialog its rows open.
 */
export function WorkspaceHeaderMenuSource({
  props,
  onChange,
}: {
  props: WorkspaceHeaderMenuMobileProps;
  onChange: (nodes: WorkspaceHeaderMenuNodes) => void;
}) {
  const workspace = useWorkspaceHeaderEntry(props.serverId, props.workspaceId);
  return workspace ? (
    <WorkspaceHeaderMenuSourceContent props={props} workspace={workspace} onChange={onChange} />
  ) : null;
}

function WorkspaceHeaderMenuSourceContent({
  props,
  workspace,
  onChange,
}: {
  props: WorkspaceHeaderMenuMobileProps;
  workspace: SidebarWorkspaceEntry;
  onChange: (nodes: WorkspaceHeaderMenuNodes) => void;
}) {
  const content = useWorkspaceHeaderMenuContent({ ...props, workspace });
  const { needsAttention } = content;
  const handleChange = useCallback(
    (menu: NativeMenuSnapshot) => onChange({ menu, needsAttention }),
    [needsAttention, onChange],
  );
  return (
    <>
      <HeadlessNativeMenu pages={content.pages} onChange={handleChange}>
        {content.rows}
      </HeadlessNativeMenu>
      {content.renameModal}
    </>
  );
}

const ATTENTION_DOT_SIZE = 6;

const styles = StyleSheet.create((theme) => ({
  headerMenuProfileIconWrapper: {
    width: 16,
    height: 16,
  },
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

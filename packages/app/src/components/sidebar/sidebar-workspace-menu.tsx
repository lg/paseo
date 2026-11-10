import { useMemo, type ComponentProps, type PropsWithChildren, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useRegenerateWorkspaceName } from "./use-regenerate-workspace-name";
import { Pressable, View, type PressableStateCallbackType } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  Archive,
  Circle,
  CircleCheck,
  Copy,
  MoreVertical,
  Pencil,
  Pin,
  PinOff,
  Sparkles,
  Tag,
  Trash2,
} from "lucide-react-native";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isNative, isWeb } from "@/constants/platform";
import { getForgePresentation, normalizeForge } from "@/git/forge";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import { densityIconProps, resolveDensity } from "@/styles/density";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import type { ShortcutKey } from "@/utils/format-shortcut";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Shortcut } from "@/components/ui/shortcut";
import { MenuSeparator, type MenuPageDefinition } from "@/components/ui/menu";
import { OpenInFileManagerMenuItem } from "@/workspace/open-in-file-manager/menu-item";
import { resolveSidebarWorkspaceAccessibilityLabel } from "@/components/sidebar/sidebar-workspace-title";
import {
  workspaceServiceLabelKey,
  type WorkspaceServiceSummary,
} from "@/components/sidebar/workspace-meta-row";
import {
  useWorkspaceLabelMenuPages,
  WORKSPACE_LABEL_PAGE_ID,
  type WorkspaceLabelTarget,
} from "@/workspace-labels/picker";
import { SnoozeMenuSubTrigger, useWorkspaceSnoozeMenuPages } from "@/workspace/snooze-menu";

const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const foregroundMutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});

const ThemedMoreVertical = withUnistyles(MoreVertical);
const ThemedCopy = withUnistyles(Copy);
const ThemedArchive = withUnistyles(Archive);
const ThemedCircle = withUnistyles(Circle);
const ThemedPencil = withUnistyles(Pencil);
const ThemedCircleCheck = withUnistyles(CircleCheck);
const ThemedPin = withUnistyles(Pin);
const ThemedPinOff = withUnistyles(PinOff);
const ThemedTag = withUnistyles(Tag);
const ThemedSparkles = withUnistyles(Sparkles);
const ThemedTrash2 = withUnistyles(Trash2);

const copyLeadingIcon = <ThemedCopy size={14} uniProps={foregroundMutedColorMapping} />;
const renameLeadingIcon = <ThemedPencil size={14} uniProps={foregroundMutedColorMapping} />;
const regenerateNameLeadingIcon = (
  <ThemedSparkles size={14} uniProps={foregroundMutedColorMapping} />
);
const markAsReadLeadingIcon = (
  <ThemedCircleCheck size={14} uniProps={foregroundMutedColorMapping} />
);
const markAsUnreadLeadingIcon = <ThemedCircle size={14} uniProps={foregroundMutedColorMapping} />;
const archiveLeadingIcon = <ThemedArchive size={14} uniProps={foregroundMutedColorMapping} />;
const deleteLeadingIcon = <ThemedTrash2 size={14} uniProps={foregroundMutedColorMapping} />;
const pinLeadingIcon = <ThemedPin size={14} uniProps={foregroundMutedColorMapping} />;
const unpinLeadingIcon = <ThemedPinOff size={14} uniProps={foregroundMutedColorMapping} />;

const triggerIconProps = densityIconProps("sm", foregroundMutedColorMapping);
const triggerIconHoveredProps = densityIconProps("sm", foregroundColorMapping);

function renderArchiveButtonIcon({ hovered }: { hovered?: boolean }) {
  return <ThemedArchive uniProps={hovered ? triggerIconHoveredProps : triggerIconProps} />;
}

// The kebab's dots read small at the compact icon size, so it goes a step past it on phones.
const KEBAB_ICON_SIZE = { xs: 22, md: ICON_SIZE.sm };
const kebabIconProps = (theme: Theme, rt: { breakpoint?: string }) => ({
  ...foregroundMutedColorMapping(theme),
  size: resolveDensity(rt, KEBAB_ICON_SIZE),
});
const kebabIconHoveredProps = (theme: Theme, rt: { breakpoint?: string }) => ({
  ...foregroundColorMapping(theme),
  size: resolveDensity(rt, KEBAB_ICON_SIZE),
});

function renderTriggerIcon({ hovered }: { hovered?: boolean }) {
  return <ThemedMoreVertical uniProps={hovered ? kebabIconHoveredProps : kebabIconProps} />;
}

export interface SidebarWorkspaceMenuProps {
  workspaceKey: string;
  serverId?: string;
  workspaceId?: string;
  workspaceLabels?: readonly string[];
  onCopyPath?: () => void;
  onCopyBranchName?: () => void;
  onRename?: () => void;
  onMarkAsRead?: () => void;
  onMarkAsUnread?: () => void;
  onArchive: () => void;
  archiveLabel?: string;
  archiveStatus?: "idle" | "pending" | "success";
  archivePendingLabel?: string;
  archiveShortcutKeys?: ShortcutKey[][] | null;
  onDelete?: () => void;
  isPinned?: boolean;
  onTogglePin?: () => void;
  onSnooze?: (until: Date) => void;
  openInFileManagerPath?: string | null;
  /**
   * Lifted so the row that reveals the kebab can keep it mounted while its menu is up. See
   * `useOpenKebabMenuVisibility`.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export interface SidebarWorkspaceMenuItemsProps extends Omit<
  SidebarWorkspaceMenuProps,
  "onArchive" | "open" | "onOpenChange"
> {
  onArchive?: () => void;
  /** Keeps Regenerate name for a surface that shows Rename itself. Defaults to having Rename. */
  canRegenerateName?: boolean;
}

type MenuSurface = "context" | "dropdown";

function WorkspaceMenuItem({
  surface,
  children,
  ...props
}: PropsWithChildren<
  Omit<ComponentProps<typeof DropdownMenuItem>, "children"> & { surface: MenuSurface }
>) {
  if (surface === "context") {
    return <ContextMenuItem {...props}>{children}</ContextMenuItem>;
  }
  return <DropdownMenuItem {...props}>{children}</DropdownMenuItem>;
}

function RegenerateNameMenuItem({
  surface,
  workspaceKey,
  serverId,
  workspaceId,
}: {
  surface: MenuSurface;
  workspaceKey: string;
  serverId: string;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const handleSelect = useRegenerateWorkspaceName(serverId, workspaceId);
  if (!handleSelect) return null;
  return (
    <WorkspaceMenuItem
      surface={surface}
      testID={`sidebar-workspace-menu-regenerate-name-${workspaceKey}`}
      leading={regenerateNameLeadingIcon}
      onSelect={handleSelect}
    >
      {t("sidebar.workspace.actions.regenerateName")}
    </WorkspaceMenuItem>
  );
}

type GroupProps = SidebarWorkspaceMenuItemsProps & { surface: MenuSurface };

export function SidebarWorkspaceMenuItems({
  beforeDelete,
  ...props
}: GroupProps & {
  /** Rows of the surface's own, after the shared groups and before Delete, which stays last. */
  beforeDelete?: ReactNode;
}): ReactNode {
  const { onArchive, onSnooze, onRename, onMarkAsRead, onMarkAsUnread, onTogglePin } = props;
  const canRegenerateName = props.canRegenerateName ?? Boolean(onRename);
  const { serverId, workspaceId, onCopyBranchName, onCopyPath, openInFileManagerPath } = props;
  // Four groups, separated where there's a row on both sides: what to do with the workspace, how
  // it sits in the list, copying its details, and deleting it.
  const groups = [
    Boolean(onArchive || onSnooze || onRename || canRegenerateName),
    Boolean(onMarkAsRead || onMarkAsUnread || onTogglePin || (serverId && workspaceId)),
    Boolean(onCopyBranchName || onCopyPath || openInFileManagerPath),
  ];
  const separatorBefore = (index: number) =>
    groups.slice(0, index).some(Boolean) ? <MenuSeparator /> : null;
  return (
    <>
      <WorkspaceActionRows {...props} canRegenerateName={canRegenerateName} />
      {groups[1] ? separatorBefore(1) : null}
      <WorkspaceListRows {...props} />
      {groups[2] ? separatorBefore(2) : null}
      <WorkspaceCopyRows {...props} />
      {beforeDelete ? (
        <>
          {separatorBefore(3)}
          {beforeDelete}
        </>
      ) : null}
      {props.onDelete ? (
        <>
          {beforeDelete ? <MenuSeparator /> : separatorBefore(3)}
          <WorkspaceMenuItem
            surface={props.surface}
            testID={`sidebar-workspace-menu-delete-${props.workspaceKey}`}
            leading={deleteLeadingIcon}
            destructive
            disabled={props.archiveStatus === "pending"}
            onSelect={props.onDelete}
          >
            Delete
          </WorkspaceMenuItem>
        </>
      ) : null}
    </>
  );
}

/** Archive, Snooze, Rename and Regenerate name. */
function WorkspaceActionRows({
  surface,
  workspaceKey,
  serverId,
  workspaceId,
  onArchive,
  archiveLabel,
  archiveStatus,
  archivePendingLabel,
  archiveShortcutKeys,
  onSnooze,
  onRename,
  canRegenerateName,
}: GroupProps) {
  const { t } = useTranslation();
  const archiveTrailing = useMemo(
    () => (archiveShortcutKeys ? <Shortcut chord={archiveShortcutKeys} /> : null),
    [archiveShortcutKeys],
  );
  return (
    <>
      {onArchive ? (
        <WorkspaceMenuItem
          surface={surface}
          testID={`sidebar-workspace-menu-archive-${workspaceKey}`}
          leading={archiveLeadingIcon}
          trailing={archiveTrailing}
          status={archiveStatus}
          pendingLabel={archivePendingLabel}
          onSelect={onArchive}
        >
          {archiveLabel ?? t("sidebar.workspace.actions.archive")}
        </WorkspaceMenuItem>
      ) : null}
      {onSnooze ? (
        <SnoozeMenuSubTrigger
          label={t("workspaceSnooze.title")}
          testID={`sidebar-workspace-menu-snooze-${workspaceKey}`}
        />
      ) : null}
      {onRename ? (
        <WorkspaceMenuItem
          surface={surface}
          testID={`sidebar-workspace-menu-rename-${workspaceKey}`}
          leading={renameLeadingIcon}
          onSelect={onRename}
        >
          {t("sidebar.workspace.actions.rename")}
        </WorkspaceMenuItem>
      ) : null}
      {canRegenerateName && serverId && workspaceId ? (
        <RegenerateNameMenuItem
          surface={surface}
          workspaceKey={workspaceKey}
          serverId={serverId}
          workspaceId={workspaceId}
        />
      ) : null}
    </>
  );
}

/** Mark as read or unread, Pin and Labels. */
function WorkspaceListRows({
  surface,
  workspaceKey,
  serverId,
  workspaceId,
  onMarkAsRead,
  onMarkAsUnread,
  isPinned,
  onTogglePin,
}: GroupProps) {
  const { t } = useTranslation();
  const labelLeading = useMemo(
    () => <ThemedTag size={14} uniProps={foregroundMutedColorMapping} />,
    [],
  );
  return (
    <>
      {onMarkAsRead ? (
        <WorkspaceMenuItem
          surface={surface}
          testID={`sidebar-workspace-menu-mark-as-read-${workspaceKey}`}
          leading={markAsReadLeadingIcon}
          onSelect={onMarkAsRead}
        >
          Mark as read
        </WorkspaceMenuItem>
      ) : null}
      {onMarkAsUnread ? (
        <WorkspaceMenuItem
          surface={surface}
          testID={`sidebar-workspace-menu-mark-as-unread-${workspaceKey}`}
          leading={markAsUnreadLeadingIcon}
          onSelect={onMarkAsUnread}
        >
          Mark as unread
        </WorkspaceMenuItem>
      ) : null}
      {onTogglePin ? (
        <WorkspaceMenuItem
          surface={surface}
          testID={`sidebar-workspace-menu-pin-${workspaceKey}`}
          leading={isPinned ? unpinLeadingIcon : pinLeadingIcon}
          onSelect={onTogglePin}
        >
          {isPinned ? t("sidebar.workspace.actions.unpin") : t("sidebar.workspace.actions.pin")}
        </WorkspaceMenuItem>
      ) : null}
      {serverId && workspaceId ? (
        <DropdownMenuSubTrigger
          id={WORKSPACE_LABEL_PAGE_ID}
          leading={labelLeading}
          testID={`sidebar-workspace-menu-labels-${workspaceKey}`}
        >
          {t("workspaceLabels.title")}
        </DropdownMenuSubTrigger>
      ) : null}
    </>
  );
}

/** Copy branch name, Copy path and Open in file manager. */
function WorkspaceCopyRows({
  surface,
  workspaceKey,
  onCopyBranchName,
  onCopyPath,
  openInFileManagerPath,
}: GroupProps) {
  const { t } = useTranslation();
  return (
    <>
      {onCopyBranchName ? (
        <WorkspaceMenuItem
          surface={surface}
          testID={`sidebar-workspace-menu-copy-branch-name-${workspaceKey}`}
          leading={copyLeadingIcon}
          onSelect={onCopyBranchName}
        >
          {t("sidebar.workspace.actions.copyBranchName")}
        </WorkspaceMenuItem>
      ) : null}
      {onCopyPath ? (
        <WorkspaceMenuItem
          surface={surface}
          testID={`sidebar-workspace-menu-copy-path-${workspaceKey}`}
          leading={copyLeadingIcon}
          onSelect={onCopyPath}
        >
          {t("sidebar.workspace.actions.copyPath")}
        </WorkspaceMenuItem>
      ) : null}
      <OpenInFileManagerMenuItem
        surface={surface}
        path={openInFileManagerPath}
        testID={`sidebar-workspace-menu-open-folder-${workspaceKey}`}
      />
    </>
  );
}

export function SidebarWorkspaceMenu({
  workspaceKey,
  serverId,
  workspaceId,
  workspaceLabels,
  onCopyPath,
  onCopyBranchName,
  onRename,
  onMarkAsRead,
  onMarkAsUnread,
  onArchive,
  archiveLabel,
  archiveStatus,
  archivePendingLabel,
  archiveShortcutKeys,
  onDelete,
  isPinned,
  onTogglePin,
  onSnooze,
  openInFileManagerPath,
  open,
  onOpenChange,
}: SidebarWorkspaceMenuProps) {
  const { t } = useTranslation();
  const workspaceTarget = useMemo<WorkspaceLabelTarget | null>(
    () =>
      serverId && workspaceId ? { serverId, workspaceId, labels: workspaceLabels ?? [] } : null,
    [serverId, workspaceId, workspaceLabels],
  );
  const pages = useWorkspaceMenuPages(workspaceTarget, onSnooze);
  const isCompact = useIsCompactFormFactor();
  const menu = (
    <DropdownMenu compactMode="sheet" open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        hitSlop={8}
        style={triggerStyle}
        accessibilityRole={isWeb ? undefined : "button"}
        accessibilityLabel={t("sidebar.workspace.actions.menu")}
        testID={`sidebar-workspace-kebab-${workspaceKey}`}
      >
        {renderTriggerIcon}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        width={260}
        pages={pages}
        sheetTitle={t("sidebar.workspace.actions.menu")}
      >
        <SidebarWorkspaceMenuItems
          surface="dropdown"
          workspaceKey={workspaceKey}
          serverId={serverId}
          workspaceId={workspaceId}
          workspaceLabels={workspaceLabels}
          onCopyPath={onCopyPath}
          onCopyBranchName={onCopyBranchName}
          onRename={onRename}
          onMarkAsRead={onMarkAsRead}
          onMarkAsUnread={onMarkAsUnread}
          onArchive={onArchive}
          archiveLabel={archiveLabel}
          archiveStatus={archiveStatus}
          archivePendingLabel={archivePendingLabel}
          archiveShortcutKeys={archiveShortcutKeys}
          onDelete={onDelete}
          isPinned={isPinned}
          onTogglePin={onTogglePin}
          onSnooze={onSnooze}
          openInFileManagerPath={openInFileManagerPath}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  // Touch rows show the kebab permanently, so a one-tap archive there would be too easy to hit.
  if (isNative || isCompact) return menu;
  return (
    <View style={styles.actions}>
      <Pressable
        hitSlop={4}
        style={archiveButtonStyle}
        disabled={archiveStatus === "pending"}
        onPress={onArchive}
        accessibilityLabel={archiveLabel ?? t("sidebar.workspace.actions.archive")}
        testID={`sidebar-workspace-archive-${workspaceKey}`}
      >
        {renderArchiveButtonIcon}
      </Pressable>
      {menu}
    </View>
  );
}

type ContextTriggerProps = Omit<
  ComponentProps<typeof ContextMenuTrigger>,
  "children" | "enabledOnMobile" | "highlightStyle"
>;

export function SidebarWorkspaceContextMenu({
  children,
  contextMenuOpen,
  onContextMenuOpenChange,
  workspace,
  leadingProjectName,
  hostBadgeLabel,
  serviceSummary,
  workspaceKey,
  onCopyPath,
  onCopyBranchName,
  onRename,
  onMarkAsRead,
  onMarkAsUnread,
  onArchive,
  archiveLabel,
  archiveStatus,
  archivePendingLabel,
  archiveShortcutKeys,
  onDelete,
  isPinned,
  onTogglePin,
  onSnooze,
  openInFileManagerPath,
  accessibilityLabel,
  highlightStyle,
  ...triggerProps
}: PropsWithChildren<
  SidebarWorkspaceMenuItemsProps &
    ContextTriggerProps & {
      contextMenuOpen: boolean;
      onContextMenuOpenChange: (open: boolean) => void;
      workspace: SidebarWorkspaceEntry;
      leadingProjectName?: string | null;
      hostBadgeLabel?: string | null;
      serviceSummary?: WorkspaceServiceSummary | null;
      highlightStyle: ComponentProps<typeof ContextMenuTrigger>["highlightStyle"];
    }
>) {
  const { t } = useTranslation();
  const pullRequestLabel = workspace.prHint
    ? t("workspace.git.pr.accessibility.pullRequest", {
        number: workspace.prHint.number,
        context: getForgePresentation(normalizeForge(workspace.prHint.forge)).changeRequestContext,
      })
    : null;
  const rowAccessibilityLabel = resolveSidebarWorkspaceAccessibilityLabel({
    workspace,
    leadingProjectName,
    hostBadgeLabel,
    pullRequestLabel,
    serviceLabel: serviceSummary
      ? t(workspaceServiceLabelKey(serviceSummary), { name: serviceSummary.name })
      : null,
    t,
  });
  const workspaceTarget = useMemo<WorkspaceLabelTarget>(
    () => ({
      serverId: workspace.serverId,
      workspaceId: workspace.workspaceId,
      labels: workspace.labels ?? [],
    }),
    [workspace],
  );
  const pages = useWorkspaceMenuPages(workspaceTarget, onSnooze);

  return (
    <ContextMenu open={contextMenuOpen} onOpenChange={onContextMenuOpenChange}>
      <ContextMenuTrigger
        {...triggerProps}
        enabledOnMobile={false}
        accessibilityLabel={accessibilityLabel ?? rowAccessibilityLabel}
        highlightStyle={highlightStyle}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        align="start"
        width={260}
        testID={`sidebar-workspace-context-menu-${workspaceKey}`}
        pages={pages}
      >
        <SidebarWorkspaceMenuItems
          surface="context"
          workspaceKey={workspaceKey}
          serverId={workspaceTarget.serverId}
          workspaceId={workspaceTarget.workspaceId}
          workspaceLabels={workspaceTarget.labels}
          onCopyPath={onCopyPath}
          onCopyBranchName={onCopyBranchName}
          onRename={onRename}
          onMarkAsRead={onMarkAsRead}
          onMarkAsUnread={onMarkAsUnread}
          onArchive={onArchive}
          archiveLabel={archiveLabel}
          archiveStatus={archiveStatus}
          archivePendingLabel={archivePendingLabel}
          archiveShortcutKeys={archiveShortcutKeys}
          onDelete={onDelete}
          isPinned={isPinned}
          onTogglePin={onTogglePin}
          onSnooze={onSnooze}
          openInFileManagerPath={openInFileManagerPath}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The pages every workspace menu can open: labels, and the snooze times when it can snooze. */
export function useWorkspaceMenuPages(
  labelTarget: WorkspaceLabelTarget | null,
  onSnooze: ((until: Date) => void) | undefined,
): readonly MenuPageDefinition[] {
  const labelPages = useWorkspaceLabelMenuPages(labelTarget);
  const snoozePages = useWorkspaceSnoozeMenuPages(onSnooze);
  return useMemo(() => [...labelPages, ...snoozePages], [labelPages, snoozePages]);
}

function triggerStyle({ hovered = false }: PressableStateCallbackType & { hovered?: boolean }) {
  return [styles.trigger, hovered && styles.triggerHovered];
}

function archiveButtonStyle({
  hovered = false,
}: PressableStateCallbackType & { hovered?: boolean }) {
  return [styles.archiveButton, hovered && styles.triggerHovered];
}

const styles = StyleSheet.create((theme) => ({
  actions: {
    flexDirection: "row",
    alignItems: "center",
  },
  archiveButton: {
    padding: 2,
    borderRadius: 4,
  },
  trigger: {
    // Larger on compact so the kebab is an easy tap target.
    width: { xs: 32, md: 18 },
    height: { xs: 32, md: 18 },
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 4,
    marginLeft: 2,
    // Center the compact box on the 20px title line it is anchored to.
    marginTop: { xs: -6, md: 0 },
    // MoreVertical paints only around the center of its SVG. Keep the padded hit box, but
    // pull the painted dots through that unused view-box space onto the trailing-content rail.
    marginRight: { xs: -14, md: -7 },
  },
  triggerHovered: {
    backgroundColor: theme.colors.surface2,
  },
}));

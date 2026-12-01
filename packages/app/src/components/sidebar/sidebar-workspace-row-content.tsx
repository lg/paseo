import { memo, useMemo, useCallback, useState, type ReactNode } from "react";
import { Text, View, type ViewStyle } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Check, CircleAlert, Folder, FolderGit2, Monitor } from "lucide-react-native";
import { bySizing } from "@/components/ui/control-geometry";
import { ProjectStatusIndicator } from "@/components/sidebar/project-leading-visual";
import type { SidebarSurfaceBackdrop } from "@/styles/surface-backdrop";
import {
  WorkspaceMetaRow,
  type WorkspaceServiceSummary,
} from "@/components/sidebar/workspace-meta-row";
import { WorkspaceHoverCard } from "@/components/workspace-hover-card";
import type { HostBadgeModel } from "@/hosts/appearance";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import { hasSidebarWorkspaceTrailing } from "@/components/sidebar/workspace-trailing";
import { densityIconBox } from "@/styles/density";
import type { Theme } from "@/styles/theme";
import type { SidebarStateBucket } from "@/utils/sidebar-agent-state";
import { getStatusDotColor } from "@/utils/status-dot-color";
import {
  STATUS_INDICATOR_ALERT_SIZE,
  STATUS_INDICATOR_DOT_SIZE,
  STATUS_INDICATOR_FILLED_DOT_SIZE,
} from "@/utils/status-indicator-geometry";
import { shouldRenderSyncedStatusLoader } from "@/utils/status-loader";
import { StatusRing } from "@/components/status-ring";
import { DensityIcon } from "@/components/ui/density-icon";
import { SCRIM_WIDTH, TrailingActionScrim } from "@/components/ui/trailing-action-scrim";
import {
  ARCHIVE_BUTTON_FOOTPRINT,
  SidebarWorkspaceArchiveButton,
  SidebarWorkspaceSnoozeButton,
} from "@/components/sidebar/sidebar-workspace-menu";
import { useWorkspaceLabelDefinitions } from "@/workspace-labels";

const needsInputColorMapping = (theme: Theme) => ({
  color: theme.colors.surface0,
  fill: getStatusDotColor({ theme, bucket: "needs_input" }) ?? undefined,
});
const checkedIconMapping = (theme: Theme) => ({
  color: theme.colors.accentForeground,
});

const ThemedCheck = withUnistyles(Check);
const ThemedCircleAlert = withUnistyles(CircleAlert);

export function SidebarWorkspaceRowFrame({
  workspace,
  isDragging = false,
  isEditingTitle = false,
  isSelectionMode = false,
  children,
}: {
  workspace: SidebarWorkspaceEntry;
  isDragging?: boolean;
  /** Hover would fade the kebab in over the title being edited and open the hover card. */
  isEditingTitle?: boolean;
  /** Hover cards would cover neighbouring rows while the user clicks through a selection. */
  isSelectionMode?: boolean;
  children: (input: {
    isHovered: boolean;
    contextMenuOpen: boolean;
    onContextMenuOpenChange: (open: boolean) => void;
    hoverHandlers: { onPointerEnter: () => void; onPointerLeave: () => void };
  }) => ReactNode;
}) {
  const [isHovered, setIsHovered] = useState(false);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const handlePointerEnter = useCallback(() => {
    if (!contextMenuOpen) setIsHovered(true);
  }, [contextMenuOpen]);
  const handlePointerLeave = useCallback(() => setIsHovered(false), []);
  const handleContextMenuOpenChange = useCallback((open: boolean) => {
    setContextMenuOpen(open);
    if (open) setIsHovered(false);
  }, []);
  const hoverHandlers = useMemo(
    () => ({ onPointerEnter: handlePointerEnter, onPointerLeave: handlePointerLeave }),
    [handlePointerEnter, handlePointerLeave],
  );

  return (
    <WorkspaceHoverCard
      workspace={workspace}
      prHint={workspace.prHint}
      isDragging={isDragging}
      disabled={contextMenuOpen || isEditingTitle || isSelectionMode}
    >
      {children({
        isHovered: isHovered && !contextMenuOpen && !isDragging && !isEditingTitle,
        contextMenuOpen,
        onContextMenuOpenChange: handleContextMenuOpenChange,
        hoverHandlers,
      })}
    </WorkspaceHoverCard>
  );
}

function SidebarWorkspaceLeadingVisual({
  workspace,
  isSelectionMode,
  isBulkSelected,
  leadingProjectName,
  leadingProjectIconDataUri,
  backdrop,
  isLoading,
  reserveIdleStatusIndicatorSpace,
}: {
  workspace: SidebarWorkspaceEntry;
  isSelectionMode: boolean;
  isBulkSelected: boolean;
  leadingProjectName: string | null;
  leadingProjectIconDataUri: string | null;
  backdrop: SidebarSurfaceBackdrop;
  isLoading: boolean;
  reserveIdleStatusIndicatorSpace: boolean;
}): ReactNode {
  if (isSelectionMode) {
    return (
      <WorkspaceSelectionCheckbox checked={isBulkSelected} workspaceKey={workspace.workspaceKey} />
    );
  }
  if (leadingProjectName) {
    return (
      <ProjectStatusIndicator
        iconDataUri={leadingProjectIconDataUri}
        displayName={leadingProjectName}
        projectViewKey={workspace.projectViewKey}
        statusBucket={workspace.statusBucket}
        backdrop={backdrop}
        loading={isLoading}
        testID={`sidebar-row-project-icon-${workspace.workspaceKey}`}
      />
    );
  }
  return (
    <WorkspaceStatusIndicator
      bucket={workspace.statusBucket}
      workspaceKind={workspace.workspaceKind}
      loading={isLoading}
      reserveIdleSpace={reserveIdleStatusIndicatorSpace}
    />
  );
}

function resolveRowContentProps(props: {
  leadingProjectName?: string | null;
  leadingProjectIconDataUri?: string | null;
  serviceSummary?: WorkspaceServiceSummary | null;
  scheduledHint?: string | null;
  isCreating?: boolean;
  isSelectionMode?: boolean;
  isBulkSelected?: boolean;
  shortcutNumber?: number | null;
  showShortcutBadge?: boolean;
  reserveIdleStatusIndicatorSpace?: boolean;
  titleEditor?: ReactNode;
  trailingCentered?: boolean;
}) {
  return {
    leadingProjectName: props.leadingProjectName ?? null,
    leadingProjectIconDataUri: props.leadingProjectIconDataUri ?? null,
    serviceSummary: props.serviceSummary ?? null,
    scheduledHint: props.scheduledHint ?? null,
    isCreating: props.isCreating ?? false,
    isSelectionMode: props.isSelectionMode ?? false,
    isBulkSelected: props.isBulkSelected ?? false,
    shortcutNumber: props.shortcutNumber ?? null,
    showShortcutBadge: props.showShortcutBadge ?? false,
    reserveIdleStatusIndicatorSpace: props.reserveIdleStatusIndicatorSpace ?? true,
    titleEditor: props.titleEditor ?? null,
    trailingCentered: props.trailingCentered ?? false,
  };
}

export const SidebarWorkspaceRowContent = memo(function SidebarWorkspaceRowContent(props: {
  workspace: SidebarWorkspaceEntry;
  hostBadge?: HostBadgeModel | null;
  /** Hoisted rows use their project icon as the leading visual because no project row contains them. */
  leadingProjectName?: string | null;
  leadingProjectIconDataUri?: string | null;
  serviceSummary?: WorkspaceServiceSummary | null;
  scheduledHint?: string | null;
  /** The row's current background, so the project status badge can knock out of it. */
  backdrop: SidebarSurfaceBackdrop;
  isHovered: boolean;
  isLoading: boolean;
  isCreating?: boolean;
  isSelectionMode?: boolean;
  isBulkSelected?: boolean;
  shortcutNumber?: number | null;
  showShortcutBadge?: boolean;
  /** Keep the empty leading slot when the workspace has no active status. */
  reserveIdleStatusIndicatorSpace?: boolean;
  /** Takes the title's place, in a box exactly one title line tall, while renaming in place. */
  titleEditor?: ReactNode;
  /**
   * Center the trailing slot on the whole row instead of the title line. Touch rows use it for
   * their permanent kebab, which then gets its own column so the text never runs under it.
   */
  trailingCentered?: boolean;
  children?: ReactNode;
}) {
  const { workspace, hostBadge, backdrop, isHovered, isLoading, children } = props;
  const {
    leadingProjectName,
    leadingProjectIconDataUri,
    serviceSummary,
    scheduledHint,
    isCreating,
    isSelectionMode,
    isBulkSelected,
    shortcutNumber,
    showShortcutBadge,
    reserveIdleStatusIndicatorSpace,
    titleEditor,
    trailingCentered,
  } = resolveRowContentProps(props);
  // The workspace carries label names; their colors live in its host's catalog, so the row is
  // where the two meet — the meta line is handed finished definitions.
  const labels = useWorkspaceLabelDefinitions(workspace.serverId, workspace.labels);
  const workspaceBranchTextStyle = useMemo(
    () => [
      styles.workspaceBranchText,
      (isHovered || isBulkSelected) && styles.workspaceBranchTextHovered,
      isCreating && styles.workspaceBranchTextCreating,
    ],
    [isHovered, isBulkSelected, isCreating],
  );

  const showShortcutOverlay = !isSelectionMode && showShortcutBadge && shortcutNumber !== null;
  const trailingSlot = trailingCentered ? null : (
    <View style={sidebarWorkspaceRowStyles.rowRight}>{children}</View>
  );

  return (
    <View style={styles.workspaceRowContent}>
      <View style={styles.workspaceRowMain}>
        <SidebarWorkspaceLeadingVisual
          workspace={workspace}
          isSelectionMode={isSelectionMode}
          isBulkSelected={isBulkSelected}
          leadingProjectName={leadingProjectName}
          leadingProjectIconDataUri={leadingProjectIconDataUri}
          backdrop={backdrop}
          isLoading={isLoading}
          reserveIdleStatusIndicatorSpace={reserveIdleStatusIndicatorSpace}
        />
        <View style={styles.workspaceContentColumn}>
          <View style={styles.workspaceTitleRow}>
            {titleEditor ? (
              <View style={styles.workspaceTitleEditorSlot}>{titleEditor}</View>
            ) : (
              <Text
                style={workspaceBranchTextStyle}
                numberOfLines={1}
                testID={`sidebar-workspace-title-${workspace.workspaceKey}`}
              >
                {workspace.name}
              </Text>
            )}
            {trailingSlot}
          </View>
          <WorkspaceMetaRow
            backdrop={backdrop}
            currentBranch={workspace.currentBranch}
            hostBadge={hostBadge ?? null}
            prHint={workspace.prHint}
            serviceSummary={serviceSummary}
            scheduledHint={scheduledHint}
            labels={labels}
            workspace={workspace}
          />
        </View>
        {trailingCentered && children ? (
          <View style={styles.trailingCentered}>{children}</View>
        ) : null}
      </View>
      {showShortcutOverlay ? (
        <View style={styles.shortcutBadgeOverlay} pointerEvents="none">
          <SidebarWorkspaceShortcutBadge number={shortcutNumber} />
        </View>
      ) : null}
    </View>
  );
});

function WorkspaceSelectionCheckbox({
  checked,
  workspaceKey,
}: {
  checked: boolean;
  workspaceKey: string;
}) {
  return (
    <View style={styles.workspaceStatusDot} testID={`sidebar-workspace-checkbox-${workspaceKey}`}>
      <View style={checked ? styles.selectionCheckboxChecked : styles.selectionCheckbox}>
        {checked ? <ThemedCheck size={11} strokeWidth={2.5} uniProps={checkedIconMapping} /> : null}
      </View>
    </View>
  );
}

function WorkspaceStatusIndicator({
  bucket,
  workspaceKind,
  loading = false,
  reserveIdleSpace = true,
}: {
  bucket: SidebarWorkspaceEntry["statusBucket"];
  workspaceKind: SidebarWorkspaceEntry["workspaceKind"];
  loading?: boolean;
  reserveIdleSpace?: boolean;
}) {
  // Busy is the only status that moves, and it is the ring rather than a dot for the same
  // reason it is a dot elsewhere: every status in the sidebar sits in this one slot, so busy
  // has to fill it without displacing anything. A row starting up and a row working are both
  // busy, so they share the ring and differ only in testID.
  if (loading) {
    return (
      <View style={styles.workspaceStatusDot} testID="workspace-status-indicator-loading">
        <StatusRing />
      </View>
    );
  }

  if (shouldRenderSyncedStatusLoader({ bucket })) {
    return (
      <View style={styles.workspaceStatusDot} testID="workspace-status-indicator-running">
        <StatusRing />
      </View>
    );
  }

  if (bucket === "needs_input") {
    return (
      <View style={styles.workspaceStatusDot} testID="workspace-status-indicator-needs_input">
        <ThemedCircleAlert size={STATUS_INDICATOR_ALERT_SIZE} uniProps={needsInputColorMapping} />
      </View>
    );
  }

  if (bucket === "attention") {
    return (
      <View style={styles.workspaceStatusDot} testID="workspace-status-indicator-attention">
        <View style={styles.standaloneStatusDot} />
      </View>
    );
  }

  if (bucket === "done") {
    // An idle row still gets a dot rather than an empty slot. Nested rows are marked as
    // workspaces by indentation alone, and with nothing in the leading slot the rail has no
    // edge to read against — a workspace carrying its own glyph starts looking like a project
    // header. The dot is muted to half opacity so it holds the rail without reporting status.
    return reserveIdleSpace ? (
      <View style={styles.workspaceStatusDot} testID="workspace-status-indicator-done">
        <View style={styles.idleStatusDot} />
      </View>
    ) : null;
  }

  let KindIcon: typeof Monitor;
  if (workspaceKind === "local_checkout") KindIcon = Monitor;
  else if (workspaceKind === "worktree") KindIcon = FolderGit2;
  else KindIcon = Folder;

  const dotColorStyle = getStatusDotColorStyle(bucket);
  return (
    <View style={styles.workspaceStatusDot} testID={`workspace-status-indicator-${bucket}`}>
      <DensityIcon icon={KindIcon} size="sm" color="foregroundMuted" />
      {dotColorStyle ? <StatusDotOverlay dotColorStyle={dotColorStyle} /> : null}
    </View>
  );
}

function StatusDotOverlay({ dotColorStyle }: { dotColorStyle: ViewStyle }) {
  return <View style={[styles.statusDotOverlay, dotColorStyle]} />;
}

function getStatusDotColorStyle(bucket: SidebarStateBucket) {
  switch (bucket) {
    case "needs_input":
      return styles.statusDotNeedsInput;
    case "failed":
      return styles.statusDotFailed;
    case "running":
      return styles.statusDotRunning;
    case "attention":
      return styles.statusDotAttention;
    case "done":
      return null;
  }
}

export const sidebarWorkspaceRowStyles = StyleSheet.create((theme) => ({
  // How far a workspace row sits inside the group header above it — a project row or a
  // status group header. Both groupings share this one indent, so every grouped workspace row
  // in the sidebar sits on the same rail regardless of how the list is grouped. Pinned rows
  // are not grouped and stay flush.
  //
  // It is row padding rather than a margin on the list, because the row's hover and selected
  // backgrounds have to keep spanning the group's full width. Indenting the container instead
  // pulls the highlight in with the content and the row stops lining up with its header.
  rowIndented: {
    paddingLeft: theme.spacing[2] + theme.spacing[2],
  },
  rowRight: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[2],
    flexShrink: 0,
  },
  shortcutBadge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: theme.spacing[1],
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1,
    borderColor: theme.colors.surface2,
    backgroundColor: theme.colors.surface0,
    flexShrink: 0,
  },
  shortcutBadgeText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    lineHeight: 14,
  },
  hidden: { opacity: 0 },
  // Stays position:relative at zero width so the absolutely-positioned kebab keeps
  // anchoring to the same right edge whether or not the slot holds anything.
  trailingActionSlot: {
    position: "relative",
    minHeight: 20,
    flexShrink: 0,
    alignItems: "flex-end",
    justifyContent: "flex-start",
  },
  trailingActionSlotReserved: {
    position: "relative",
    minWidth: 18,
    minHeight: 20,
    flexShrink: 0,
    alignItems: "flex-end",
    justifyContent: "flex-start",
  },
  trailingActionOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "flex-start",
  },
}));

export function SidebarWorkspaceShortcutBadge({ number }: { number: number }) {
  return (
    <View style={sidebarWorkspaceRowStyles.shortcutBadge}>
      <Text style={sidebarWorkspaceRowStyles.shortcutBadgeText}>{number}</Text>
    </View>
  );
}

export type SidebarWorkspaceTrailingPresentation = "visible" | "hidden" | "absent";

/**
 * What the trailing slot shows for a row.
 *
 * The trailing content survives the kebab on hover and fades under the scrim instead of
 * blinking out. Touch has no hover, so its permanent kebab still hides the content outright
 * rather than scrimming an unhovered row whose background doesn't match the gradient.
 */
export function resolveTrailingActionVisibility({
  workspace,
  hasArchiveAction,
  isHovered,
  isTouchPlatform,
  showShortcut,
  isSelectionMode = false,
}: {
  workspace: SidebarWorkspaceEntry;
  hasArchiveAction: boolean;
  isHovered: boolean;
  isTouchPlatform: boolean;
  showShortcut: boolean;
  isSelectionMode?: boolean;
}): {
  trailingPresentation: SidebarWorkspaceTrailingPresentation;
  showKebab: boolean;
  showArchiveButton: boolean;
  showScrim: boolean;
  renderSlot: boolean;
  reserveSlotWidth: boolean;
} {
  const hasTrailing = hasSidebarWorkspaceTrailing(workspace);
  const allowRowActions = hasArchiveAction && !isSelectionMode;
  const showKebab = Boolean(allowRowActions && (isHovered || isTouchPlatform)) && !showShortcut;
  // Touch permanently replaces the stats with the menu. Only temporary shortcut hints
  // conceal content while retaining its width, so desktop rows do not shift.
  const hasContent = hasTrailing && !(allowRowActions && isTouchPlatform);
  let trailingPresentation: SidebarWorkspaceTrailingPresentation = "absent";
  if (hasContent) trailingPresentation = showShortcut ? "hidden" : "visible";
  return {
    trailingPresentation,
    showKebab,
    // One-click archive is a pointer affordance: on touch it would sit a few pixels from the
    // kebab and turn a miss into an archive.
    showArchiveButton: showKebab && isHovered && !isTouchPlatform,
    // The scrim paints the row's own hover background, so it can only be drawn on a hovered
    // row — over an unhovered one the gradient fades to the wrong color. That is also why
    // touch, which shows the kebab without ever hovering, never gets one.
    showScrim: showKebab && isHovered,
    renderSlot: allowRowActions || hasTrailing,
    // The slot only holds width for something that permanently sits in it. Trailing content
    // does; the kebab only does on touch, where there is no hover for it to appear on and so
    // no scrim to let it overlay the title. Everywhere else the width goes back to the title
    // and the kebab fades in over its tail.
    reserveSlotWidth: hasContent || (allowRowActions && isTouchPlatform),
  };
}

export function SidebarWorkspaceTrailingActionSlot({
  reserveWidth,
  children,
}: {
  reserveWidth: boolean;
  children: ReactNode;
}) {
  return (
    <View
      style={
        reserveWidth
          ? sidebarWorkspaceRowStyles.trailingActionSlotReserved
          : sidebarWorkspaceRowStyles.trailingActionSlot
      }
    >
      {children}
    </View>
  );
}

export function SidebarWorkspaceTrailingActionBase({
  presentation,
  children,
}: {
  presentation: SidebarWorkspaceTrailingPresentation;
  children: ReactNode;
}) {
  if (presentation === "absent") return null;
  return (
    <View style={presentation === "hidden" ? sidebarWorkspaceRowStyles.hidden : undefined}>
      {children}
    </View>
  );
}

export function SidebarWorkspaceTrailingActionOverlay({
  visible,
  scrimBackdrop,
  workspaceKey,
  onArchiveButtonPress,
  onSnoozeButtonPress,
  children,
}: {
  visible: boolean;
  /** Fade the row into the kebab when something (the diff stat) is still rendered behind it. */
  scrimBackdrop?: SidebarSurfaceBackdrop;
  workspaceKey: string;
  /**
   * Shows the archive button left of the kebab. It overlays the title like the kebab does, so
   * the scrim widens to cover it rather than the slot reserving its width.
   */
  onArchiveButtonPress?: () => void;
  /**
   * Replaces the hover archive button with a one-click snooze button on workspaces that have an
   * active scheduled task.
   */
  onSnoozeButtonPress?: () => void;
  children: ReactNode;
}) {
  if (!visible || !children) return null;
  const hasQuickAction = Boolean(onSnoozeButtonPress || onArchiveButtonPress);
  let quickActionButton: ReactNode = null;
  if (onSnoozeButtonPress) {
    quickActionButton = (
      <SidebarWorkspaceSnoozeButton workspaceKey={workspaceKey} onSnooze={onSnoozeButtonPress} />
    );
  } else if (onArchiveButtonPress) {
    quickActionButton = (
      <SidebarWorkspaceArchiveButton workspaceKey={workspaceKey} onArchive={onArchiveButtonPress} />
    );
  }
  return (
    <>
      {scrimBackdrop ? (
        <TrailingActionScrim
          backdrop={scrimBackdrop}
          width={hasQuickAction ? SCRIM_WIDTH + ARCHIVE_BUTTON_FOOTPRINT : SCRIM_WIDTH}
          testID="sidebar-workspace-trailing-scrim"
        />
      ) : null}
      <View style={sidebarWorkspaceRowStyles.trailingActionOverlay}>
        {quickActionButton}
        {children}
      </View>
    </>
  );
}

// The status dot centres on the title's first line, so both share its line height. Compressed
// desktop rows tighten it.
const TITLE_LINE_HEIGHT = { xs: 20, md: 18 };

const styles = StyleSheet.create((theme) => ({
  workspaceRowContent: {
    position: "relative",
  },
  workspaceRowMain: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[2],
    width: "100%",
  },
  workspaceContentColumn: {
    flex: 1,
    minWidth: 0,
  },
  trailingCentered: {
    alignSelf: "center",
    flexShrink: 0,
  },
  workspaceTitleRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  shortcutBadgeOverlay: {
    position: "absolute",
    top: 1,
    right: 0,
  },
  workspaceStatusDot: {
    position: "relative",
    width: densityIconBox("md"),
    height: TITLE_LINE_HEIGHT,
    borderRadius: theme.borderRadius.full,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  selectionCheckbox: {
    width: bySizing({ touch: 18, pointer: 15 }),
    height: bySizing({ touch: 18, pointer: 15 }),
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1.5,
    borderColor: theme.colors.borderAccent,
    alignItems: "center",
    justifyContent: "center",
  },
  selectionCheckboxChecked: {
    width: bySizing({ touch: 18, pointer: 15 }),
    height: bySizing({ touch: 18, pointer: 15 }),
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1.5,
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  statusDotOverlay: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: STATUS_INDICATOR_DOT_SIZE,
    height: STATUS_INDICATOR_DOT_SIZE,
    borderRadius: theme.borderRadius.full,
    borderWidth: 1,
  },
  standaloneStatusDot: {
    width: STATUS_INDICATOR_FILLED_DOT_SIZE,
    height: STATUS_INDICATOR_FILLED_DOT_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: getStatusDotColor({ theme, bucket: "attention" }) ?? undefined,
  },
  idleStatusDot: {
    width: STATUS_INDICATOR_FILLED_DOT_SIZE,
    height: STATUS_INDICATOR_FILLED_DOT_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.foregroundExtraMuted,
    opacity: 0.3,
  },
  // The title owns the first line outright now that the host, change request and CI moved
  // to the meta row, so it takes the full width the trailing slot leaves behind.
  workspaceBranchText: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: "400",
    lineHeight: TITLE_LINE_HEIGHT,
    opacity: 0.76,
    flex: 1,
    minWidth: 0,
  },
  workspaceTitleEditorSlot: {
    height: TITLE_LINE_HEIGHT,
    flex: 1,
    minWidth: 0,
  },
  workspaceBranchTextCreating: {
    opacity: 0.92,
  },
  workspaceBranchTextHovered: {
    opacity: 1,
  },
  statusDotNeedsInput: {
    backgroundColor: getStatusDotColor({ theme, bucket: "needs_input" }) ?? undefined,
    borderColor: theme.colors.surface0,
  },
  statusDotFailed: {
    backgroundColor: getStatusDotColor({ theme, bucket: "failed" }) ?? undefined,
    borderColor: theme.colors.surface0,
  },
  statusDotRunning: {
    backgroundColor: getStatusDotColor({ theme, bucket: "running" }) ?? undefined,
    borderColor: theme.colors.surface0,
  },
  statusDotAttention: {
    backgroundColor: getStatusDotColor({ theme, bucket: "attention" }) ?? undefined,
    borderColor: theme.colors.surface0,
  },
}));

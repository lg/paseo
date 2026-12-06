import { memo, type ReactNode, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  AlarmClockOff,
  GitBranch,
  MoreVertical,
  Pause,
  Pencil,
  Play,
  RotateCw,
  Server,
  Trash2,
} from "lucide-react-native";
import { DiffStat } from "@/components/diff-stat";
import { ProjectIconView } from "@/components/project-icon-view";
import { resolveSidebarWorkspaceDiffStat } from "@/components/sidebar/workspace-trailing";
import { WorkspaceHoverCard } from "@/components/workspace-hover-card";
import { ProjectStatusIndicator } from "@/components/sidebar/project-leading-visual";
import {
  sidebarDrawerRowActionStyle,
  type SidebarDrawerDetailItem,
  SidebarDrawerRow,
  SidebarDrawerRowAction,
  SidebarDrawerRowTime,
} from "@/components/sidebar/sidebar-drawer-group";
import {
  SidebarAlarmClockIcon,
  SidebarClockIcon,
  WorkspaceMetaPrTrailing,
} from "@/components/sidebar/workspace-meta-row";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isNative, isWeb } from "@/constants/platform";
import { useScheduleMutations } from "@/hooks/use-schedule-mutations";
import type { AggregatedSchedule } from "@/hooks/use-schedules";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { HostBadgeModel } from "@/hosts/appearance";
import { SidebarFlipRow } from "@/components/sidebar/sidebar-row-flipper";
import { HostCornerBadge } from "@/hosts/host-corner-badge";
import { confirmScheduleDelete } from "@/schedules/confirm-schedule-delete";
import { formatScheduledRunTime, formatScheduledRunTimes } from "@/schedules/sidebar-scheduled";
import {
  navigateToWorkspace,
  useActiveWorkspaceSelection,
} from "@/stores/navigation-active-workspace-store";
import type { SidebarSurfaceBackdrop } from "@/styles/surface-backdrop";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";
import { getForgePresentation, normalizeForge } from "@/git/forge";
import { useHostFeature } from "@/runtime/host-features";
import {
  isPendingChangeRequestWorkspaceSnooze,
  isPendingScheduleWorkspaceSnooze,
  type WorkspaceSnoozeChangeRequestOption,
  type WorkspaceSnoozeChoice,
} from "@/workspace/snooze";
import { SnoozeMenuSubTrigger, useWorkspaceSnoozeMenuPages } from "@/workspace/snooze-menu";
import { useWorkspaceSnooze } from "@/workspace/use-workspace-snooze";

const HOST_BADGE_SIZE = 10;

const ThemedAlarmClockOff = withUnistyles(AlarmClockOff);
const ThemedGitBranch = withUnistyles(GitBranch);
const ThemedServer = withUnistyles(Server);
const ThemedMoreVertical = withUnistyles(MoreVertical);
const ThemedRotateCw = withUnistyles(RotateCw);
const ThemedPencil = withUnistyles(Pencil);
const ThemedPause = withUnistyles(Pause);
const ThemedPlay = withUnistyles(Play);
const ThemedTrash2 = withUnistyles(Trash2);
const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const destructiveColorMapping = (theme: Theme) => ({ color: theme.colors.destructive });
const wakeMenuIcon = (
  <ThemedAlarmClockOff size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />
);
const runNowMenuIcon = (
  <ThemedRotateCw size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />
);
const editMenuIcon = <ThemedPencil size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />;
const pauseMenuIcon = <ThemedPause size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />;
const resumeMenuIcon = <ThemedPlay size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />;
const deleteMenuIcon = <ThemedTrash2 size={ICON_SIZE.sm} uniProps={destructiveColorMapping} />;

/**
 * A snoozed workspace in the Scheduled drawer, among the schedules: its wake or next run time
 * under its name, and diff stat (or PR wait label) at the end of the title line. Pressing it opens
 * the workspace. Hovering swaps the trailing slot for wake now and a menu that also changes the
 * time.
 */
export const SnoozedWorkspaceRow = memo(function SnoozedWorkspaceRow({
  workspace,
  heartbeats,
  now,
  showHost,
  serverName,
  iconDataUri,
  hostBadge,
  onWorkspacePress,
  onEditSchedule,
}: {
  workspace: SidebarWorkspaceEntry;
  heartbeats?: readonly AggregatedSchedule[];
  now: Date;
  showHost: boolean;
  serverName: string;
  iconDataUri: string | null;
  hostBadge: HostBadgeModel | null;
  onWorkspacePress?: () => void;
  onEditSchedule?: (schedule: AggregatedSchedule) => void;
}) {
  const { t } = useTranslation();
  const { serverId, workspaceId, workspaceKey } = workspace;
  const isCompact = useIsCompactFormFactor();
  const isTouch = isNative || isCompact;
  const [menuOpen, setMenuOpen] = useState(false);
  const [schedulePending, setSchedulePending] = useState<"run" | "toggle" | "delete" | null>(null);
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  const selected =
    activeWorkspaceSelection?.serverId === serverId &&
    activeWorkspaceSelection?.workspaceId === workspaceId;

  const snooze = useWorkspaceSnooze();
  const scheduleMutations = useScheduleMutations({ serverId });
  const supportsSnoozeChangeRequest = useHostFeature(serverId, "workspaceSnoozeChangeRequest");
  const isWaitingOnChangeRequest = isPendingChangeRequestWorkspaceSnooze(
    workspace.changeRequestSnooze,
  );
  const isWaitingOnSchedule = isPendingScheduleWorkspaceSnooze(workspace.scheduleSnooze);
  const primaryHeartbeat = heartbeats?.[0] ?? null;
  const isChecking =
    workspace.scheduledCheckRunning === true || Boolean(heartbeats?.some((item) => item.running));

  const runScheduleAction = useCallback(
    (key: "run" | "toggle" | "delete", action: () => Promise<void>) => {
      setSchedulePending(key);
      void action()
        .catch(() => undefined)
        .finally(() => setSchedulePending(null));
    },
    [],
  );

  const handleWake = useCallback(
    () => snooze({ serverId, workspaceId }, null),
    [serverId, snooze, workspaceId],
  );
  const handleChangeTime = useCallback(
    (choice: WorkspaceSnoozeChoice) => snooze({ serverId, workspaceId }, choice),
    [serverId, snooze, workspaceId],
  );
  const handlePress = useCallback(() => {
    onWorkspacePress?.();
    navigateToWorkspace({ serverId, workspaceId });
  }, [onWorkspacePress, serverId, workspaceId]);

  const handleRunHeartbeatNow = useCallback(() => {
    if (!primaryHeartbeat) return;
    runScheduleAction("run", () => scheduleMutations.runScheduleNow(primaryHeartbeat.id));
  }, [primaryHeartbeat, runScheduleAction, scheduleMutations]);

  const handleToggleHeartbeat = useCallback(() => {
    if (!primaryHeartbeat) return;
    runScheduleAction("toggle", () =>
      primaryHeartbeat.status === "paused"
        ? scheduleMutations.resumeSchedule(primaryHeartbeat.id)
        : scheduleMutations.pauseSchedule(primaryHeartbeat.id),
    );
  }, [primaryHeartbeat, runScheduleAction, scheduleMutations]);

  const handleEditHeartbeat = useCallback(() => {
    if (!primaryHeartbeat) return;
    onEditSchedule?.(primaryHeartbeat);
  }, [onEditSchedule, primaryHeartbeat]);

  const handleDeleteHeartbeat = useCallback(() => {
    if (!primaryHeartbeat) return;
    runScheduleAction("delete", async () => {
      if (await confirmScheduleDelete(primaryHeartbeat)) {
        await scheduleMutations.deleteSchedule(primaryHeartbeat.id);
      }
    });
  }, [primaryHeartbeat, runScheduleAction, scheduleMutations]);

  const forgePresentation = useMemo(
    () => getForgePresentation(normalizeForge(workspace.prHint?.forge)),
    [workspace.prHint?.forge],
  );

  const detail = useMemo<SidebarDrawerDetailItem[]>(
    () =>
      buildSnoozedRowDetail({
        heartbeats,
        isWaitingOnChangeRequest,
        snoozedUntil: workspace.snoozedUntil,
        now,
        showHost,
        serverName,
        branch: workspace.currentBranch ?? workspace.workspaceDirectoryLabel,
        t,
      }),
    [
      heartbeats,
      isWaitingOnChangeRequest,
      now,
      serverName,
      showHost,
      t,
      workspace.currentBranch,
      workspace.snoozedUntil,
      workspace.workspaceDirectoryLabel,
    ],
  );

  const renderDetailTrailing = useCallback(
    (backdrop: SidebarSurfaceBackdrop) =>
      workspace.prHint ? (
        <WorkspaceMetaPrTrailing prHint={workspace.prHint} backdrop={backdrop} />
      ) : null,
    [workspace.prHint],
  );

  const renderIcon = useCallback(
    (isHovered: boolean) => {
      let backdrop: SidebarSurfaceBackdrop = "surfaceSidebar";
      if (selected) backdrop = "surfaceSidebarSelected";
      else if (isHovered) backdrop = "surfaceSidebarHover";
      if (isChecking) {
        return (
          <ProjectStatusIndicator
            iconDataUri={iconDataUri}
            displayName={workspace.projectName}
            projectViewKey={workspace.projectViewKey}
            statusBucket="running"
            backdrop={backdrop}
            testID={`sidebar-snoozed-running-indicator-${workspaceKey}`}
          />
        );
      }
      return (
        <>
          <ProjectIconView
            iconDataUri={iconDataUri}
            initial={projectIconPlaceholderLabelFromDisplayName(workspace.projectName)
              .charAt(0)
              .toUpperCase()}
            projectViewKey={workspace.projectViewKey}
            size={ICON_SIZE.md}
            textStyle={styles.iconFallbackText}
          />
          {hostBadge ? (
            <HostCornerBadge
              badge={hostBadge}
              size={HOST_BADGE_SIZE}
              backdrop={backdrop}
              style={styles.hostBadgePosition}
              testID={`sidebar-snoozed-host-badge-${workspaceKey}`}
            />
          ) : null}
        </>
      );
    },
    [
      hostBadge,
      iconDataUri,
      isChecking,
      selected,
      workspace.projectName,
      workspace.projectViewKey,
      workspaceKey,
    ],
  );

  const changeRequestOption = useMemo<WorkspaceSnoozeChangeRequestOption | null>(() => {
    if (
      isWaitingOnChangeRequest ||
      !supportsSnoozeChangeRequest ||
      workspace.prHint?.state !== "open"
    ) {
      return null;
    }
    return {
      url: workspace.prHint.url,
      number: workspace.prHint.number,
      forge: workspace.prHint.forge,
    };
  }, [isWaitingOnChangeRequest, supportsSnoozeChangeRequest, workspace.prHint]);

  const menu = useMemo(
    () => (
      <SnoozedRowMenu
        workspace={workspace}
        primaryHeartbeat={primaryHeartbeat}
        schedulePending={schedulePending}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        onWake={handleWake}
        onChangeTime={handleChangeTime}
        onRunHeartbeatNow={primaryHeartbeat ? handleRunHeartbeatNow : undefined}
        onEditHeartbeat={primaryHeartbeat && onEditSchedule ? handleEditHeartbeat : undefined}
        onToggleHeartbeat={primaryHeartbeat ? handleToggleHeartbeat : undefined}
        onDeleteHeartbeat={primaryHeartbeat ? handleDeleteHeartbeat : undefined}
        changeRequestOption={changeRequestOption}
      />
    ),
    [
      changeRequestOption,
      handleChangeTime,
      handleDeleteHeartbeat,
      handleEditHeartbeat,
      handleRunHeartbeatNow,
      handleToggleHeartbeat,
      handleWake,
      menuOpen,
      onEditSchedule,
      primaryHeartbeat,
      schedulePending,
      workspace,
    ],
  );
  const wakeTime = formatSnoozedRowWakeLabel({
    isWaitingOnSchedule,
    primaryHeartbeat,
    isWaitingOnChangeRequest,
    snoozedUntil: workspace.snoozedUntil,
    forgePresentation,
    now,
    t,
  });
  const diffStat = resolveSidebarWorkspaceDiffStat(workspace);
  const hasHeartbeats = Boolean(heartbeats && heartbeats.length > 0);
  const useScheduleMetaTrailing =
    !isWaitingOnChangeRequest && (isWaitingOnSchedule || !hasHeartbeats);
  const renderDesktopTrailing = useCallback(() => {
    if (diffStat) {
      return <DiffStat additions={diffStat.additions} deletions={diffStat.deletions} />;
    }
    return null;
  }, [diffStat]);
  const renderTouchTrailing = useCallback(() => {
    let leading: ReactNode = <SidebarDrawerRowTime label={wakeTime} />;
    if (useScheduleMetaTrailing) {
      leading = diffStat ? (
        <DiffStat additions={diffStat.additions} deletions={diffStat.deletions} />
      ) : null;
    }
    return (
      <View style={styles.touchTrailing}>
        {leading}
        {menu}
      </View>
    );
  }, [diffStat, menu, useScheduleMetaTrailing, wakeTime]);
  const showRunNowAction = !isTouch && Boolean(primaryHeartbeat);
  const renderActions = useCallback(
    () => (
      <>
        {isTouch ? null : (
          <SidebarDrawerRowAction
            renderIcon={renderWakeIcon}
            label={t("workspaceSnooze.wakeNow")}
            pending={false}
            disabled={false}
            onPress={handleWake}
            testID={`sidebar-snoozed-wake-${workspaceKey}`}
          />
        )}
        {showRunNowAction ? (
          <SidebarDrawerRowAction
            renderIcon={renderRunNowIcon}
            label={t("sidebar.scheduled.runNow")}
            pending={schedulePending === "run"}
            disabled={schedulePending !== null}
            onPress={handleRunHeartbeatNow}
            testID={`sidebar-snoozed-run-${workspaceKey}`}
          />
        ) : null}
        {menu}
      </>
    ),
    [
      handleRunHeartbeatNow,
      handleWake,
      isTouch,
      menu,
      schedulePending,
      showRunNowAction,
      t,
      workspaceKey,
    ],
  );

  const actionCount = resolveSnoozedActionCount(isTouch, showRunNowAction);
  const renderRowTrailing = resolveSnoozedRowTrailing({
    isTouch,
    useScheduleMetaTrailing,
    renderTouchTrailing,
    renderDesktopTrailing,
  });

  return (
    <SidebarFlipRow flipKey={`snoozed:${workspaceKey}`}>
      <WorkspaceHoverCard
        workspace={workspace}
        prHint={workspace.prHint ?? null}
        isDragging={false}
        disabled={menuOpen}
      >
        <SidebarDrawerRow
          renderIcon={renderIcon}
          label={workspace.name}
          detail={detail}
          renderDetailTrailing={workspace.prHint ? renderDetailTrailing : undefined}
          trailingLabel={useScheduleMetaTrailing ? "" : wakeTime}
          renderTrailing={renderRowTrailing}
          renderActions={renderActions}
          actionCount={actionCount}
          actionsPending={!isTouch && (menuOpen || schedulePending !== null)}
          showActionsOnHover={!isTouch}
          emphasis="live"
          dimmed={primaryHeartbeat?.status === "paused"}
          selected={selected}
          onPress={handlePress}
          accessibilityLabel={`${workspace.projectName}, ${workspace.name}, ${t("workspaceSnooze.snoozed")}`}
          testID={`sidebar-snoozed-row-${workspaceKey}`}
        />
      </WorkspaceHoverCard>
    </SidebarFlipRow>
  );
});

function resolveSnoozedActionCount(isTouch: boolean, showRunNowAction: boolean): number {
  if (isTouch) return 1;
  return showRunNowAction ? 3 : 2;
}

function resolveSnoozedRowTrailing(params: {
  isTouch: boolean;
  useScheduleMetaTrailing: boolean;
  renderTouchTrailing: () => ReactNode;
  renderDesktopTrailing: () => ReactNode;
}): (() => ReactNode) | undefined {
  if (params.isTouch) return params.renderTouchTrailing;
  if (params.useScheduleMetaTrailing) return params.renderDesktopTrailing;
  return undefined;
}

function buildSnoozedRowDetail(params: {
  heartbeats?: readonly AggregatedSchedule[];
  isWaitingOnChangeRequest: boolean;
  snoozedUntil: string | null;
  now: Date;
  showHost: boolean;
  serverName: string;
  branch: string;
  t: ReturnType<typeof useTranslation>["t"];
}): SidebarDrawerDetailItem[] {
  const {
    heartbeats,
    isWaitingOnChangeRequest,
    snoozedUntil,
    now,
    showHost,
    serverName,
    branch,
    t,
  } = params;
  if (heartbeats && heartbeats.length > 0) {
    let scheduleText: string;
    if (!heartbeats.some((item) => item.status === "active")) {
      scheduleText = t("workspaceSnooze.scheduledPaused");
    } else {
      scheduleText = formatScheduledRunTimes(heartbeats, now) || t("workspaceSnooze.snoozed");
    }
    return [
      {
        key: "schedule",
        Icon: SidebarClockIcon,
        iconTone: "warning",
        text: scheduleText,
        keepWidth: true,
      },
      ...(showHost ? [{ key: "host", Icon: ThemedServer, text: serverName }] : []),
      { key: "branch", Icon: ThemedGitBranch, text: branch, fill: true },
    ];
  }
  const wakeText = formatScheduledRunTime(snoozedUntil, now) || t("workspaceSnooze.snoozed");
  return [
    ...(isWaitingOnChangeRequest
      ? []
      : [
          {
            key: "snoozed",
            Icon: SidebarAlarmClockIcon,
            iconTone: "warning" as const,
            text: wakeText,
            keepWidth: true,
          },
        ]),
    ...(showHost ? [{ key: "host", Icon: ThemedServer, text: serverName }] : []),
    { key: "branch", Icon: ThemedGitBranch, text: branch, fill: true },
  ];
}

function SnoozedRowMenu({
  workspace,
  primaryHeartbeat,
  schedulePending,
  open,
  onOpenChange,
  onWake,
  onChangeTime,
  onRunHeartbeatNow,
  onEditHeartbeat,
  onToggleHeartbeat,
  onDeleteHeartbeat,
  changeRequestOption,
}: {
  workspace: SidebarWorkspaceEntry;
  primaryHeartbeat: AggregatedSchedule | null;
  schedulePending: "run" | "toggle" | "delete" | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onWake: () => void;
  onChangeTime: (choice: WorkspaceSnoozeChoice) => void;
  onRunHeartbeatNow?: () => void;
  onEditHeartbeat?: () => void;
  onToggleHeartbeat?: () => void;
  onDeleteHeartbeat?: () => void;
  changeRequestOption: WorkspaceSnoozeChangeRequestOption | null;
}) {
  const { t } = useTranslation();
  const pages = useWorkspaceSnoozeMenuPages(onChangeTime, changeRequestOption);
  const paused = primaryHeartbeat?.status === "paused";
  return (
    <DropdownMenu compactMode="sheet" open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        hitSlop={2}
        style={sidebarDrawerRowActionStyle}
        accessibilityRole={isWeb ? undefined : "button"}
        accessibilityLabel={t("sidebar.workspace.actions.menu")}
        testID={`sidebar-snoozed-kebab-${workspace.workspaceKey}`}
      >
        {renderKebabIcon}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width={220} pages={pages} sheetTitle={workspace.name}>
        <DropdownMenuItem
          leading={wakeMenuIcon}
          onSelect={onWake}
          testID={`sidebar-snoozed-menu-wake-${workspace.workspaceKey}`}
        >
          {t("workspaceSnooze.wakeNow")}
        </DropdownMenuItem>
        {primaryHeartbeat ? (
          <>
            {onRunHeartbeatNow ? (
              <DropdownMenuItem
                leading={runNowMenuIcon}
                status={schedulePending === "run" ? "pending" : "idle"}
                pendingLabel={t("sidebar.scheduled.starting")}
                onSelect={onRunHeartbeatNow}
                testID={`sidebar-snoozed-menu-run-${workspace.workspaceKey}`}
              >
                {t("sidebar.scheduled.runNow")}
              </DropdownMenuItem>
            ) : null}
            {onEditHeartbeat ? (
              <DropdownMenuItem
                leading={editMenuIcon}
                onSelect={onEditHeartbeat}
                testID={`sidebar-snoozed-menu-edit-schedule-${workspace.workspaceKey}`}
              >
                {t("sidebar.scheduled.edit")}
              </DropdownMenuItem>
            ) : null}
            {onToggleHeartbeat ? (
              <DropdownMenuItem
                leading={paused ? resumeMenuIcon : pauseMenuIcon}
                status={schedulePending === "toggle" ? "pending" : "idle"}
                pendingLabel={t(
                  paused ? "sidebar.scheduled.resuming" : "sidebar.scheduled.pausing",
                )}
                onSelect={onToggleHeartbeat}
                testID={`sidebar-snoozed-menu-toggle-schedule-${workspace.workspaceKey}`}
              >
                {t(paused ? "sidebar.scheduled.resume" : "sidebar.scheduled.pause")}
              </DropdownMenuItem>
            ) : null}
          </>
        ) : (
          <SnoozeMenuSubTrigger
            label={t("workspaceSnooze.changeTime")}
            testID={`sidebar-snoozed-menu-change-time-${workspace.workspaceKey}`}
          />
        )}
        {primaryHeartbeat && onDeleteHeartbeat ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              leading={deleteMenuIcon}
              destructive
              status={schedulePending === "delete" ? "pending" : "idle"}
              pendingLabel={t("sidebar.scheduled.deleting")}
              onSelect={onDeleteHeartbeat}
              testID={`sidebar-snoozed-menu-delete-schedule-${workspace.workspaceKey}`}
            >
              {t("sidebar.scheduled.delete")}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function formatSnoozedRowWakeLabel(input: {
  isWaitingOnSchedule: boolean;
  primaryHeartbeat: AggregatedSchedule | null;
  isWaitingOnChangeRequest: boolean;
  snoozedUntil: string | null;
  forgePresentation: ReturnType<typeof getForgePresentation>;
  now: Date;
  t: ReturnType<typeof useTranslation>["t"];
}): string {
  if (input.isWaitingOnSchedule && input.primaryHeartbeat) {
    if (input.primaryHeartbeat.status === "paused") {
      return input.t("sidebar.scheduled.paused");
    }
    return formatScheduledRunTime(input.primaryHeartbeat.nextRunAt, input.now);
  }
  if (!input.isWaitingOnChangeRequest) {
    return formatScheduledRunTime(input.snoozedUntil, input.now);
  }
  return input.t("workspaceSnooze.waitingOnPr", {
    context: input.forgePresentation.changeRequestContext,
  });
}

function renderRunNowIcon({ hovered }: { hovered?: boolean }) {
  return (
    <ThemedRotateCw
      size={ICON_SIZE.sm}
      uniProps={hovered ? foregroundColorMapping : foregroundMutedColorMapping}
    />
  );
}

function renderWakeIcon({ hovered }: { hovered?: boolean }) {
  return (
    <ThemedAlarmClockOff
      size={ICON_SIZE.sm}
      uniProps={hovered ? foregroundColorMapping : foregroundMutedColorMapping}
    />
  );
}

function renderKebabIcon({ hovered }: { hovered?: boolean }) {
  return (
    <ThemedMoreVertical
      size={ICON_SIZE.sm}
      uniProps={hovered ? foregroundColorMapping : foregroundMutedColorMapping}
    />
  );
}

const styles = StyleSheet.create({
  // Overhangs the icon's bottom-left corner, by the same amount as the status badge on live rows.
  hostBadgePosition: {
    left: -4,
    bottom: -4,
  },
  iconFallbackText: {
    fontSize: 9,
  },
  touchTrailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
});

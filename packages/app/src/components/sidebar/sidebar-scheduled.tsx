import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  Bot,
  CalendarClock,
  Server,
  MoreVertical,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCw,
  Trash2,
} from "lucide-react-native";
import type { ScheduleTarget } from "@getpaseo/protocol/schedule/types";
import { ProjectIconView } from "@/components/project-icon-view";
import { ProjectStatusIndicator } from "@/components/sidebar/project-leading-visual";
import { StatusRing } from "@/components/status-ring";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isNative, isWeb } from "@/constants/platform";
import { confirmScheduleDelete } from "@/schedules/confirm-schedule-delete";
import {
  sidebarDrawerRowActionStyle,
  type SidebarDrawerDetailItem,
  SidebarDrawerRowTime,
  SidebarDrawerGroup,
  SidebarDrawerRow,
  SidebarDrawerRowAction,
} from "@/components/sidebar/sidebar-drawer-group";
import { useScheduleMutations } from "@/hooks/use-schedule-mutations";
import { useSchedules, type AggregatedSchedule } from "@/hooks/use-schedules";
import { useRetainedPanelActive } from "@/components/retained-panel";
import type {
  SidebarProjectEntry,
  SidebarWorkspaceEntry,
} from "@/hooks/use-sidebar-workspaces-list";
import type { HostBadgeModel } from "@/hosts/appearance";
import { HostCornerBadge } from "@/hosts/host-corner-badge";
import {
  resolveProjectIconHostBadge,
  useProjectIconHostBadges,
} from "@/hosts/use-project-icon-host-badges";
import type { ProjectIconTarget } from "@/projects/icon-target";
import { useProjectIcons } from "@/projects/icons";
import { ScheduledHoverCard } from "@/components/sidebar/sidebar-scheduled-hover-card";
import { SidebarClockIcon } from "@/components/sidebar/workspace-meta-row";
import { SnoozedWorkspaceRow } from "@/components/sidebar/sidebar-snoozed-row";
import { useHosts } from "@/runtime/host-runtime";
import {
  formatScheduledRunTime,
  listScheduledItemsForSidebar,
} from "@/schedules/sidebar-scheduled";
import { groupHeartbeatsByWorkspaceKey } from "@/schedules/workspace-heartbeats";
import { useSessionStore, type SessionState } from "@/stores/session-store";
import { useActiveWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { useScheduleFormStore } from "@/stores/schedule-form-store";
import { useHasVerticalBarRail, useHasWideVerticalBarRail } from "@/vertical-bar/has-rail";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { densityIconProps } from "@/styles/density";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { getStatusDotColor } from "@/utils/status-dot-color";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";
import { subscribeToRelativeTimeTick } from "@/utils/relative-time-ticker";
import { formatCadence, resolveScheduleTitle } from "@/utils/schedule-format";
import { shortenPath } from "@/utils/shorten-path";
import { normalizeWorkspaceOpaqueId } from "@/utils/workspace-identity";

const HOST_BADGE_SIZE = 10;

const ThemedCalendarClock = withUnistyles(CalendarClock);
const ThemedPlus = withUnistyles(Plus);
const ThemedBot = withUnistyles(Bot);
const ThemedServer = withUnistyles(Server);
const ThemedPause = withUnistyles(Pause);
const ThemedPlay = withUnistyles(Play);
const ThemedRotateCw = withUnistyles(RotateCw);
const ThemedMoreVertical = withUnistyles(MoreVertical);
const ThemedPencil = withUnistyles(Pencil);
const ThemedTrash2 = withUnistyles(Trash2);
const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const destructiveColorMapping = (theme: Theme) => ({ color: theme.colors.destructive });
const editMenuIcon = <ThemedPencil size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />;
const pauseMenuIcon = <ThemedPause size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />;
const resumeMenuIcon = <ThemedPlay size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />;
const runNowMenuIcon = (
  <ThemedRotateCw size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />
);
const deleteMenuIcon = <ThemedTrash2 size={ICON_SIZE.sm} uniProps={destructiveColorMapping} />;
const scheduledGroupIcon = (
  <ThemedCalendarClock uniProps={densityIconProps("sm", foregroundMutedColorMapping)} />
);
const scheduledRunningGroupIcon = (
  <ThemedCalendarClock
    uniProps={densityIconProps("sm", (theme) => ({
      color: getStatusDotColor({ theme, bucket: "running" }) ?? theme.colors.foregroundMuted,
    }))}
  />
);

interface ScheduleProject {
  viewKey: string;
  projectName: string;
}

/**
 * The active and paused schedules and the snoozed workspaces as the "Scheduled" drawer, above
 * Archived: soonest first, paused schedules last. Each row shows when it next runs or wakes, and
 * under its title how often and where. Pressing a schedule opens its edit sheet. Hovering one swaps
 * its time for pause or resume, run now and a menu, and shows a card with the rest of its details.
 * The header's + opens a new schedule. Snoozed rows are `SnoozedWorkspaceRow`.
 */
export function SidebarScheduled({
  projects,
  projectIconTargets,
  snoozedWorkspaces,
  onWorkspacePress,
}: {
  projects: readonly SidebarProjectEntry[];
  projectIconTargets: readonly ProjectIconTarget[];
  snoozedWorkspaces: readonly SidebarWorkspaceEntry[];
  onWorkspacePress?: () => void;
}) {
  const { t } = useTranslation();
  const expanded = useSidebarCollapsedSectionsStore((state) => state.scheduledExpanded);
  const toggleScheduledExpanded = useSidebarCollapsedSectionsStore(
    (state) => state.toggleScheduledExpanded,
  );
  const isPanelActive = useRetainedPanelActive();
  const { loadState } = useSchedules();
  const sessions = useSessionStore((state) => (isPanelActive ? state.sessions : EMPTY_SESSIONS));
  const now = useMinuteNow();
  const loadedSchedules = loadState.status === "loaded" ? loadState.data : EMPTY_SCHEDULES;
  const heartbeatsByWorkspaceKey = useMemo(
    () => groupHeartbeatsByWorkspaceKey(loadedSchedules, sessions, now),
    [loadedSchedules, now, sessions],
  );
  const hiddenScheduleKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const heartbeats of heartbeatsByWorkspaceKey.values()) {
      for (const heartbeat of heartbeats) {
        keys.add(`${heartbeat.serverId}:${heartbeat.id}`);
      }
    }
    return keys;
  }, [heartbeatsByWorkspaceKey]);
  const items = useMemo(
    () =>
      listScheduledItemsForSidebar(loadedSchedules, snoozedWorkspaces, now, {
        hiddenScheduleKeys,
        heartbeatsByWorkspaceKey,
      }),
    [heartbeatsByWorkspaceKey, hiddenScheduleKeys, loadedSchedules, now, snoozedWorkspaces],
  );
  const hasRunningScheduledCheck = useMemo(
    () =>
      items.some((item) => {
        if (item.kind === "schedule") return item.schedule.running === true;
        if (item.workspace.scheduledCheckRunning) return true;
        const heartbeats = heartbeatsByWorkspaceKey.get(item.workspace.workspaceKey);
        return Boolean(heartbeats?.some((heartbeat) => heartbeat.running));
      }),
    [heartbeatsByWorkspaceKey, items],
  );
  const hosts = useHosts();
  const showHost = hosts.length > 1;
  const hostLabelByServerId = useMemo(
    () => new Map(hosts.map((host) => [host.serverId, host.label])),
    [hosts],
  );
  const iconByViewKey = useProjectIcons({ projects: projectIconTargets });
  const projectIconHostBadges = useProjectIconHostBadges(projects);
  const projectByPlacement = useMemo(() => {
    const map = new Map<string, ScheduleProject>();
    for (const project of projects) {
      for (const host of project.hosts) {
        map.set(`${host.serverId}:${host.projectId}`, {
          viewKey: project.viewKey,
          projectName: project.projectName,
        });
      }
    }
    return map;
  }, [projects]);

  const openCreate = useScheduleFormStore((state) => state.openCreate);
  const openEdit = useScheduleFormStore((state) => state.openEdit);
  const newScheduleButton = useMemo(() => <NewScheduleButton onPress={openCreate} />, [openCreate]);
  const hasVerticalBar = useHasVerticalBarRail();
  const hasWideRail = useHasWideVerticalBarRail(false);
  const hasRail = hasVerticalBar || hasWideRail;
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  // Collapsed, Scheduled still lists the snoozed workspace you are on, like Working and Archived.
  const selectedCollapsedWorkspace = useMemo(() => {
    if (expanded || !activeWorkspaceSelection) return null;
    for (const item of items) {
      if (
        item.kind === "snooze" &&
        item.workspace.serverId === activeWorkspaceSelection.serverId &&
        item.workspace.workspaceId === activeWorkspaceSelection.workspaceId
      ) {
        return item.workspace;
      }
    }
    return null;
  }, [activeWorkspaceSelection, expanded, items]);
  const collapsedChildren = useMemo(
    () =>
      selectedCollapsedWorkspace ? (
        <View testID="sidebar-scheduled-collapsed-row">
          <SnoozedWorkspaceRow
            workspace={selectedCollapsedWorkspace}
            heartbeats={heartbeatsByWorkspaceKey.get(selectedCollapsedWorkspace.workspaceKey)}
            now={now}
            showHost={showHost}
            serverName={
              hostLabelByServerId.get(selectedCollapsedWorkspace.serverId) ??
              selectedCollapsedWorkspace.serverId
            }
            iconDataUri={iconByViewKey.get(selectedCollapsedWorkspace.projectViewKey) ?? null}
            hostBadge={resolveProjectIconHostBadge(
              projectIconHostBadges,
              selectedCollapsedWorkspace,
            )}
            onWorkspacePress={onWorkspacePress}
            onEditSchedule={openEdit}
          />
        </View>
      ) : null,
    [
      heartbeatsByWorkspaceKey,
      hostLabelByServerId,
      iconByViewKey,
      now,
      onWorkspacePress,
      openEdit,
      projectIconHostBadges,
      selectedCollapsedWorkspace,
      showHost,
    ],
  );

  return (
    <SidebarDrawerGroup
      label={t("sidebar.statusBucket.scheduled")}
      icon={hasRunningScheduledCheck ? scheduledRunningGroupIcon : scheduledGroupIcon}
      count={
        loadState.status === "loaded" || snoozedWorkspaces.length > 0 ? String(items.length) : ""
      }
      // With a system bar the bar's + menu has New schedule, beside the sidebar's other actions.
      headerAction={hasRail ? undefined : newScheduleButton}
      expanded={expanded}
      onToggle={toggleScheduledExpanded}
      rowCount={items.length}
      name="scheduled"
      collapsedChildren={collapsedChildren}
    >
      {items.map((item) =>
        item.kind === "schedule" ? (
          <ScheduledRow
            key={`${item.schedule.serverId}:${item.schedule.id}`}
            schedule={item.schedule}
            now={now}
            showHost={showHost}
            projectByPlacement={projectByPlacement}
            iconByViewKey={iconByViewKey}
            projectIconHostBadges={projectIconHostBadges}
            onPress={openEdit}
          />
        ) : (
          <SnoozedWorkspaceRow
            key={item.workspace.workspaceKey}
            workspace={item.workspace}
            heartbeats={heartbeatsByWorkspaceKey.get(item.workspace.workspaceKey)}
            now={now}
            showHost={showHost}
            serverName={hostLabelByServerId.get(item.workspace.serverId) ?? item.workspace.serverId}
            iconDataUri={iconByViewKey.get(item.workspace.projectViewKey) ?? null}
            hostBadge={resolveProjectIconHostBadge(projectIconHostBadges, item.workspace)}
            onWorkspacePress={onWorkspacePress}
            onEditSchedule={openEdit}
          />
        ),
      )}
    </SidebarDrawerGroup>
  );
}

const ScheduledRow = memo(function ScheduledRow({
  schedule,
  now,
  showHost,
  projectByPlacement,
  iconByViewKey,
  projectIconHostBadges,
  onPress,
}: {
  schedule: AggregatedSchedule;
  now: Date;
  showHost: boolean;
  projectByPlacement: ReadonlyMap<string, ScheduleProject>;
  iconByViewKey: ReadonlyMap<string, string | null>;
  projectIconHostBadges: ReturnType<typeof useProjectIconHostBadges>;
  onPress: (schedule: AggregatedSchedule) => void;
}) {
  const { t } = useTranslation();
  const { serverId, id } = schedule;
  const title = resolveScheduleTitle(schedule);
  const paused = schedule.status === "paused";
  const projectId = useSessionStore((state) =>
    selectScheduleProjectId(state, serverId, schedule.target),
  );
  const project = projectId ? (projectByPlacement.get(`${serverId}:${projectId}`) ?? null) : null;
  const hostBadge = project
    ? resolveProjectIconHostBadge(projectIconHostBadges, {
        serverId,
        projectName: project.projectName,
      })
    : null;
  const iconDataUri = project ? (iconByViewKey.get(project.viewKey) ?? null) : null;
  const targetLabel = useSessionStore((state) =>
    selectScheduleTargetLabel(state, serverId, schedule.target, project?.projectName ?? null),
  );
  const cadence = formatCadence(schedule.cadence, {
    compact: true,
    oneTime: schedule.maxRuns === 1,
    referenceDate: schedule.nextRunAt,
  });
  const isHeartbeat = schedule.target.type === "agent";
  const detail = useMemo<SidebarDrawerDetailItem[]>(
    () => [
      // A heartbeat names the agent it wakes. A new-agent schedule's folder is left to the
      // project icon and the hover card.
      ...(isHeartbeat
        ? [{ key: "agent", Icon: ThemedBot, text: targetLabel, keepWidth: true }]
        : []),
      { key: "cadence", Icon: SidebarClockIcon, iconTone: "warning" as const, text: cadence },
      ...(showHost ? [{ key: "host", Icon: ThemedServer, text: schedule.serverName }] : []),
    ],
    [cadence, isHeartbeat, schedule.serverName, showHost, targetLabel],
  );

  // Like the old Schedules screen: a heartbeat (a schedule on an existing agent) only edits and
  // deletes, a new-agent schedule also pauses, resumes and runs now.
  const canRun = schedule.target.type === "new-agent";
  // Touch has no hover, so the menu always shows, after the time.
  const isCompact = useIsCompactFormFactor();
  const isTouch = isNative || isCompact;
  const [menuOpen, setMenuOpen] = useState(false);

  const mutations = useScheduleMutations({ serverId });
  const [pending, setPending] = useState<ScheduledRowAction | null>(null);
  const runAction = useCallback((key: ScheduledRowAction, action: () => Promise<void>) => {
    setPending(key);
    // Mutations roll back their own optimistic writes on error and refetch on settle.
    void action()
      .catch(() => undefined)
      .finally(() => setPending(null));
  }, []);
  const handleToggle = useCallback(
    () =>
      runAction("toggle", () =>
        paused ? mutations.resumeSchedule(id) : mutations.pauseSchedule(id),
      ),
    [id, mutations, paused, runAction],
  );
  const handleRunNow = useCallback(
    () => runAction("run", () => mutations.runScheduleNow(id)),
    [id, mutations, runAction],
  );
  const handleDelete = useCallback(
    () =>
      runAction("delete", async () => {
        if (await confirmScheduleDelete(schedule)) await mutations.deleteSchedule(id);
      }),
    [id, mutations, runAction, schedule],
  );
  const handlePress = useCallback(() => onPress(schedule), [onPress, schedule]);

  const renderIcon = useCallback(
    (isHovered: boolean) => (
      <ScheduleIcon
        project={project}
        iconDataUri={iconDataUri}
        hostBadge={hostBadge}
        isHovered={isHovered}
        running={schedule.running === true}
        testID={`sidebar-scheduled-host-badge-${serverId}:${id}`}
      />
    ),
    [hostBadge, iconDataUri, id, project, schedule.running, serverId],
  );
  const menu = useMemo(
    () => (
      <ScheduledRowMenu
        schedule={schedule}
        canRun={canRun}
        pending={pending}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        onEdit={handlePress}
        onToggle={handleToggle}
        onRunNow={handleRunNow}
        onDelete={handleDelete}
      />
    ),
    [canRun, handleDelete, handlePress, handleRunNow, handleToggle, menuOpen, pending, schedule],
  );
  const runTime = paused
    ? t("sidebar.scheduled.paused")
    : formatScheduledRunTime(schedule.nextRunAt, now);
  const renderTouchTrailing = useCallback(
    () => (
      <View style={styles.touchTrailing}>
        <SidebarDrawerRowTime label={runTime} />
        {menu}
      </View>
    ),
    [menu, runTime],
  );
  const showQuickActions = canRun && !isTouch;
  const renderActions = useCallback(
    () => (
      <>
        {showQuickActions ? (
          <>
            <SidebarDrawerRowAction
              renderIcon={paused ? renderResumeIcon : renderPauseIcon}
              label={t(paused ? "sidebar.scheduled.resume" : "sidebar.scheduled.pause")}
              pending={pending === "toggle"}
              disabled={pending !== null}
              onPress={handleToggle}
              testID={`sidebar-scheduled-${paused ? "resume" : "pause"}-${serverId}:${id}`}
            />
            <SidebarDrawerRowAction
              renderIcon={renderRunNowIcon}
              label={t("sidebar.scheduled.runNow")}
              pending={pending === "run"}
              disabled={pending !== null}
              onPress={handleRunNow}
              testID={`sidebar-scheduled-run-${serverId}:${id}`}
            />
          </>
        ) : null}
        {menu}
      </>
    ),
    [handleRunNow, handleToggle, id, menu, paused, pending, serverId, showQuickActions, t],
  );

  return (
    <ScheduledHoverCard
      schedule={schedule}
      targetLabel={targetLabel}
      showHost={showHost}
      disabled={menuOpen}
    >
      <SidebarDrawerRow
        renderIcon={renderIcon}
        label={title}
        detail={detail}
        trailingLabel={runTime}
        renderTrailing={isTouch ? renderTouchTrailing : undefined}
        renderActions={renderActions}
        actionCount={showQuickActions ? 3 : 1}
        actionsPending={!isTouch && (pending !== null || menuOpen)}
        showActionsOnHover={!isTouch}
        emphasis="live"
        dimmed={paused}
        onPress={handlePress}
        accessibilityLabel={`${title}, ${paused ? t("sidebar.scheduled.paused") : t("sidebar.statusBucket.scheduled")}`}
        testID={`sidebar-scheduled-row-${serverId}:${id}`}
      />
    </ScheduledHoverCard>
  );
});

type ScheduledRowAction = "toggle" | "run" | "delete";

/** Every action the old Schedules screen's row menu had. */
function ScheduledRowMenu({
  schedule,
  canRun,
  pending,
  open,
  onOpenChange,
  onEdit,
  onToggle,
  onRunNow,
  onDelete,
}: {
  schedule: AggregatedSchedule;
  canRun: boolean;
  pending: ScheduledRowAction | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: () => void;
  onToggle: () => void;
  onRunNow: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const key = `${schedule.serverId}:${schedule.id}`;
  const paused = schedule.status === "paused";
  return (
    <DropdownMenu compactMode="sheet" open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        hitSlop={2}
        style={sidebarDrawerRowActionStyle}
        accessibilityRole={isWeb ? undefined : "button"}
        accessibilityLabel={t("sidebar.scheduled.actions")}
        testID={`sidebar-scheduled-kebab-${key}`}
      >
        {renderKebabIcon}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width={220} sheetTitle={resolveScheduleTitle(schedule)}>
        <DropdownMenuItem
          leading={editMenuIcon}
          onSelect={onEdit}
          testID={`sidebar-scheduled-menu-edit-${key}`}
        >
          {t("sidebar.scheduled.edit")}
        </DropdownMenuItem>
        {canRun ? (
          <>
            <DropdownMenuItem
              leading={paused ? resumeMenuIcon : pauseMenuIcon}
              status={pending === "toggle" ? "pending" : "idle"}
              pendingLabel={t(paused ? "sidebar.scheduled.resuming" : "sidebar.scheduled.pausing")}
              onSelect={onToggle}
              testID={`sidebar-scheduled-menu-${paused ? "resume" : "pause"}-${key}`}
            >
              {t(paused ? "sidebar.scheduled.resume" : "sidebar.scheduled.pause")}
            </DropdownMenuItem>
            <DropdownMenuItem
              leading={runNowMenuIcon}
              status={pending === "run" ? "pending" : "idle"}
              pendingLabel={t("sidebar.scheduled.starting")}
              onSelect={onRunNow}
              testID={`sidebar-scheduled-menu-run-${key}`}
            >
              {t("sidebar.scheduled.runNow")}
            </DropdownMenuItem>
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          leading={deleteMenuIcon}
          destructive
          status={pending === "delete" ? "pending" : "idle"}
          pendingLabel={t("sidebar.scheduled.deleting")}
          onSelect={onDelete}
          testID={`sidebar-scheduled-menu-delete-${key}`}
        >
          {t("sidebar.scheduled.delete")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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

function ScheduleIcon({
  project,
  iconDataUri,
  hostBadge,
  isHovered,
  running,
  testID,
}: {
  project: ScheduleProject | null;
  iconDataUri: string | null;
  hostBadge: HostBadgeModel | null;
  isHovered: boolean;
  running: boolean;
  testID: string;
}) {
  const backdrop = isHovered ? "surfaceSidebarHover" : "surfaceSidebar";
  // A schedule whose project the sidebar doesn't know shows the group's clock instead.
  if (!project) {
    return (
      <View style={styles.fallbackIcon}>
        {running ? (
          <StatusRing />
        ) : (
          <ThemedCalendarClock size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />
        )}
      </View>
    );
  }
  if (running) {
    return (
      <ProjectStatusIndicator
        iconDataUri={iconDataUri}
        displayName={project.projectName}
        projectViewKey={project.viewKey}
        statusBucket="running"
        backdrop={backdrop}
        testID={testID}
      />
    );
  }
  return (
    <>
      <ProjectIconView
        iconDataUri={iconDataUri}
        initial={projectIconPlaceholderLabelFromDisplayName(project.projectName)
          .charAt(0)
          .toUpperCase()}
        projectViewKey={project.viewKey}
        size={ICON_SIZE.md}
        textStyle={styles.iconFallbackText}
      />
      {hostBadge ? (
        <HostCornerBadge
          badge={hostBadge}
          size={HOST_BADGE_SIZE}
          backdrop={backdrop}
          style={styles.hostBadgePosition}
          testID={testID}
        />
      ) : null}
    </>
  );
}

function NewScheduleButton({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  // Matches the new workspace `+` at the top of the phone sidebar.
  const isCompact = useIsCompactFormFactor();
  return (
    <ToolbarButton
      label={t("sidebar.scheduled.newSchedule")}
      compact={isCompact}
      hitSlop={4}
      onPress={onPress}
      testID="sidebar-scheduled-new"
    >
      <ThemedPlus
        size={isCompact ? ICON_SIZE.lg : ICON_SIZE.sm}
        uniProps={foregroundMutedColorMapping}
      />
    </ToolbarButton>
  );
}

function renderPauseIcon({ hovered }: { hovered?: boolean }) {
  return (
    <ThemedPause
      size={ICON_SIZE.sm}
      uniProps={hovered ? foregroundColorMapping : foregroundMutedColorMapping}
    />
  );
}

function renderResumeIcon({ hovered }: { hovered?: boolean }) {
  return (
    <ThemedPlay
      size={ICON_SIZE.sm}
      uniProps={hovered ? foregroundColorMapping : foregroundMutedColorMapping}
    />
  );
}

function renderRunNowIcon({ hovered }: { hovered?: boolean }) {
  return (
    <ThemedRotateCw
      size={ICON_SIZE.sm}
      uniProps={hovered ? foregroundColorMapping : foregroundMutedColorMapping}
    />
  );
}

/**
 * The project a schedule works in: its agent's workspace for a heartbeat, or the project rooted at
 * its directory for a new-agent schedule.
 */
function selectScheduleProjectId(
  state: { sessions: Record<string, SessionState | undefined> },
  serverId: string,
  target: ScheduleTarget,
): string | null {
  const session = state.sessions[serverId];
  if (!session) return null;
  let cwd: string;
  if (target.type === "agent") {
    const agent = session.agents.get(target.agentId);
    if (!agent) return null;
    const workspaceId = normalizeWorkspaceOpaqueId(agent.workspaceId);
    const workspace = workspaceId ? session.workspaces.get(workspaceId) : undefined;
    if (workspace) return workspace.projectId;
    cwd = agent.cwd;
  } else {
    cwd = target.config.cwd;
  }
  const root = cwd.trim();
  for (const project of session.projects.values()) {
    if (project.projectRootPath === root) return project.projectId;
  }
  return null;
}

/** What a schedule works on: its agent's title for a heartbeat, else its project or folder. */
function selectScheduleTargetLabel(
  state: { sessions: Record<string, SessionState | undefined> },
  serverId: string,
  target: ScheduleTarget,
  projectName: string | null,
): string {
  if (target.type === "agent") {
    const agent = state.sessions[serverId]?.agents.get(target.agentId);
    if (!agent) return "Agent unavailable";
    return agent.title?.trim() || "Untitled agent";
  }
  return projectName ?? shortenPath(target.config.cwd);
}

/** The current time, moved along every minute so expiry and day blocks stay current. */
function useMinuteNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => subscribeToRelativeTimeTick("minute", () => setNow(new Date())), []);
  return now;
}

const EMPTY_SCHEDULES: readonly AggregatedSchedule[] = [];
const EMPTY_SESSIONS: ReturnType<typeof useSessionStore.getState>["sessions"] = {};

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
  fallbackIcon: {
    width: ICON_SIZE.md,
    height: ICON_SIZE.md,
    alignItems: "center",
    justifyContent: "center",
  },
});

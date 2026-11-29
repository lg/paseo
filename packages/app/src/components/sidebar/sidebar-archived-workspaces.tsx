import {
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type LayoutChangeEvent, type ScrollView, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ArchiveRestore, CircleArrowDown, Trash2 } from "lucide-react-native";
import { ProjectIconView } from "@/components/project-icon-view";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { SidebarArchivedEnd } from "@/components/sidebar/sidebar-archived-end";
import { SidebarFlipRow } from "@/components/sidebar/sidebar-row-flipper";
import {
  SidebarDrawerDivider,
  SidebarDrawerGroup,
  SidebarDrawerRow,
  SidebarDrawerRowAction,
  SidebarDrawerRowTime,
} from "@/components/sidebar/sidebar-drawer-group";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useActiveWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useCompactTimeAgo } from "@/hooks/use-time-ago";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { HostBadgeModel } from "@/hosts/appearance";
import { HostCornerBadge } from "@/hosts/host-corner-badge";
import {
  resolveProjectIconHostBadge,
  useProjectIconHostBadges,
} from "@/hosts/use-project-icon-host-badges";
import { createProjectIconTarget, type ProjectIconTarget } from "@/projects/icon-target";
import { useProjectIcons } from "@/projects/icons";
import { createProjectViewKey } from "@/projects/workspace-structure";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { densityIconProps } from "@/styles/density";
import { navigateToAgent } from "@/utils/navigate-to-agent";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";
import { subscribeToRelativeTimeTick } from "@/utils/relative-time-ticker";
import {
  type ArchivedWorkspace,
  archivedDayKey,
  archivedDayLabel,
} from "@/workspace/archived-workspaces";
import { useWorkspaceDelete } from "@/workspace/use-workspace-delete";
import { useWorkspaceUnarchive } from "@/workspace/use-workspace-unarchive";

const HOST_BADGE_SIZE = 10;

const ThemedCircleArrowDown = withUnistyles(CircleArrowDown);
const ThemedArchiveRestore = withUnistyles(ArchiveRestore);
const ThemedTrash2 = withUnistyles(Trash2);
const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);
const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const archivedGroupIcon = (
  <ThemedCircleArrowDown uniProps={densityIconProps("sm", foregroundMutedColorMapping)} />
);

interface ArchivedRow {
  workspace: ArchivedWorkspace;
  projectViewKey: string;
  /** `serverId:projectId`. A project on two hosts has one view key but an icon per host. */
  placementKey: string;
}

interface ArchivedDay {
  key: string;
  label: string;
  rows: ArchivedRow[];
}

/**
 * The archived workspaces as the "Archived" drawer at the bottom of the sidebar. Pressing a row
 * opens its workspace screen, which offers to unarchive it. Hovering one swaps its time for delete
 * and unarchive buttons. Unarchiving opens the workspace too, so the row stays selected as it
 * moves back into the live list, and then the drawer slides closed.
 *
 * A row's testID ends in the same workspace key as its live row, so the web row flipper slides
 * it from where the live row was into the top of this stack. Scrolling near the stack's end loads
 * older History. Each day starts with a divider, "Today" or its date. Pressing a day in the heat
 * map opens the drawer and scrolls to that day's divider.
 */
export function SidebarArchivedWorkspaces({
  workspaces,
  hasMore,
  total,
  loading = false,
  projects,
  projectIconTargets,
  onWorkspacePress,
  onEndVisibleChange,
}: {
  workspaces: readonly ArchivedWorkspace[];
  /** Older History is still unloaded, so the loaded rows are a floor. */
  hasMore: boolean;
  /** The hosts' own count of archived workspaces. Null if a host predates it. */
  total: number | null;
  /** True while hosts are still connecting or answering and no archived rows have arrived yet. */
  loading?: boolean;
  projects: readonly SidebarProjectEntry[];
  projectIconTargets: readonly ProjectIconTarget[];
  onWorkspacePress?: () => void;
  onEndVisibleChange: (visible: boolean) => void;
}) {
  const { t } = useTranslation();
  // Read here rather than in the sidebar list, so toggling doesn't re-render the row flipper,
  // which would slide the header and fade the rows in on their own.
  const expanded = useSidebarCollapsedSectionsStore((state) => state.archivedExpanded);
  const toggleArchivedExpanded = useSidebarCollapsedSectionsStore(
    (state) => state.toggleArchivedExpanded,
  );
  const closeRequested = useSidebarCollapsedSectionsStore((state) => state.archivedCloseRequested);
  const clearArchivedCloseRequest = useSidebarCollapsedSectionsStore(
    (state) => state.clearArchivedCloseRequest,
  );
  const openRequested = useSidebarCollapsedSectionsStore((state) => state.archivedOpenRequested);
  const clearArchivedOpenRequest = useSidebarCollapsedSectionsStore(
    (state) => state.clearArchivedOpenRequest,
  );
  const { scrollRef, revealDayKey, onDayLayout } = useArchivedDayReveal(expanded);
  const today = useToday();
  const { days, iconTargets } = useMemo(() => {
    const liveTargetByProject = new Map(
      projectIconTargets.map((target) => [`${target.serverId}:${target.projectId}`, target]),
    );
    const nextDays: ArchivedDay[] = [];
    const targets = new Map<string, ProjectIconTarget>();
    for (const workspace of workspaces) {
      const placementKey = `${workspace.serverId}:${workspace.projectId}`;
      const liveTarget = liveTargetByProject.get(placementKey);
      // A project still in the sidebar keeps its view key, so the fallback icon color matches.
      const projectViewKey =
        liveTarget?.projectViewKey ??
        createProjectViewKey({
          kind: "placement",
          serverId: workspace.serverId,
          projectId: workspace.projectId,
        });
      const target = createProjectIconTarget({
        projectViewKey: placementKey,
        placement: liveTarget ?? {
          serverId: workspace.serverId,
          projectId: workspace.projectId,
          iconWorkingDir: workspace.iconWorkingDir,
        },
      });
      if (target) targets.set(placementKey, target);
      const dayKey = archivedDayKey(workspace.archivedAt);
      let day = nextDays[nextDays.length - 1];
      if (day?.key !== dayKey) {
        day = { key: dayKey, label: archivedDayLabel(workspace.archivedAt, today), rows: [] };
        nextDays.push(day);
      }
      day.rows.push({ workspace, projectViewKey, placementKey });
    }
    return { days: nextDays, iconTargets: [...targets.values()] };
  }, [projectIconTargets, today, workspaces]);

  const rowCount = days.reduce((count, day) => count + day.rows.length, 0);
  const iconByPlacementKey = useProjectIcons({ projects: iconTargets });
  const projectIconHostBadges = useProjectIconHostBadges(projects);
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  // Collapsed, Archived still lists the workspace you are on, like Working and the groups above.
  const selectedCollapsedRow = useMemo(() => {
    if (expanded || !activeWorkspaceSelection) return null;
    for (const day of days) {
      for (const row of day.rows) {
        if (
          row.workspace.serverId === activeWorkspaceSelection.serverId &&
          row.workspace.workspaceId === activeWorkspaceSelection.workspaceId
        ) {
          return row;
        }
      }
    }
    return null;
  }, [activeWorkspaceSelection, days, expanded]);
  const collapsedChildren = useMemo(
    () =>
      selectedCollapsedRow ? (
        <View testID="sidebar-archived-collapsed-row">
          <ArchivedWorkspaceRow
            row={selectedCollapsedRow}
            iconDataUri={iconByPlacementKey.get(selectedCollapsedRow.placementKey) ?? null}
            hostBadge={resolveProjectIconHostBadge(
              projectIconHostBadges,
              selectedCollapsedRow.workspace,
            )}
            onWorkspacePress={onWorkspacePress}
          />
        </View>
      ) : null,
    [iconByPlacementKey, onWorkspacePress, projectIconHostBadges, selectedCollapsedRow],
  );

  if (days.length === 0 && !loading) return null;

  return (
    <SidebarDrawerGroup
      label={t("sidebar.statusBucket.archived")}
      icon={archivedGroupIcon}
      count={formatArchivedCount({ total, loaded: workspaces.length, hasMore, loading })}
      expanded={expanded}
      onToggle={toggleArchivedExpanded}
      closeRequested={closeRequested}
      onCloseRequestHandled={clearArchivedCloseRequest}
      openRequested={openRequested}
      onOpenRequestHandled={clearArchivedOpenRequest}
      scrollRef={scrollRef}
      rowCount={rowCount}
      name="archived"
      collapsedChildren={collapsedChildren}
    >
      {days.length === 0 && loading ? (
        <View style={styles.loadingState} testID="sidebar-archived-loading">
          <ThemedLoadingSpinner size="small" uniProps={foregroundMutedColorMapping} />
        </View>
      ) : (
        <>
          {/* Each day is its own block, so its sticky divider leaves with its last row. */}
          {days.map((day) => (
            <ArchivedDayBlock
              key={day.key}
              dayKey={day.key}
              revealing={day.key === revealDayKey}
              onLayout={onDayLayout}
            >
              <SidebarDrawerDivider label={day.label} testID={`sidebar-archived-day-${day.key}`} />
              {day.rows.map((row) => (
                <ArchivedWorkspaceRow
                  key={row.workspace.key}
                  row={row}
                  iconDataUri={iconByPlacementKey.get(row.placementKey) ?? null}
                  hostBadge={resolveProjectIconHostBadge(projectIconHostBadges, row.workspace)}
                  onWorkspacePress={onWorkspacePress}
                />
              ))}
            </ArchivedDayBlock>
          ))}
          <SidebarArchivedEnd onVisibleChange={onEndVisibleChange} />
        </>
      )}
    </SidebarDrawerGroup>
  );
}

/**
 * Scrolls the open drawer to the day a heat map press asked for. The day's block reports its place
 * when it's laid out, which happens once the drawer is open and the day's page of rows has loaded.
 * In a drawer that was open already the block is asked for its place instead.
 */
function useArchivedDayReveal(expanded: boolean): {
  scrollRef: RefObject<ScrollView | null>;
  /** The day to scroll to, while the open drawer is on screen. */
  revealDayKey: string | null;
  onDayLayout: (dayKey: string, top: number) => void;
} {
  const scrollRef = useRef<ScrollView>(null);
  // A press on the home screen can open the drawer before the sidebar itself is on screen, and a
  // hidden sidebar lays its blocks out at zero, like a collapsed drawer does.
  const onScreen = useRetainedPanelActive() && expanded;
  const revealDayKey = useSidebarCollapsedSectionsStore((state) =>
    onScreen ? (state.archivedRevealDay?.key ?? null) : null,
  );
  const clearRevealDay = useSidebarCollapsedSectionsStore((state) => state.clearArchivedRevealDay);

  // Closing the drawer gives up on a day that never loaded, so it can't scroll the drawer later.
  // Only closing does: the sidebar mounts its list again the first time it opens, and a press on
  // the home screen is what opened it. Opening starts at the top, since a closed drawer drops the
  // rows it was scrolled to and a hidden native scroll view keeps its offset.
  const wasExpanded = useRef(expanded);
  useEffect(() => {
    if (wasExpanded.current && !expanded) clearRevealDay();
    if (!wasExpanded.current && expanded) scrollRef.current?.scrollTo({ y: 0, animated: false });
    wasExpanded.current = expanded;
  }, [clearRevealDay, expanded]);

  const onDayLayout = useCallback(
    (dayKey: string, top: number) => {
      if (dayKey !== revealDayKey) return;
      scrollRef.current?.scrollTo({ y: top, animated: true });
      clearRevealDay();
    },
    [clearRevealDay, revealDayKey],
  );

  return { scrollRef, revealDayKey, onDayLayout };
}

function ArchivedDayBlock({
  dayKey,
  revealing,
  onLayout,
  children,
}: {
  dayKey: string;
  /** The open drawer was asked to scroll here. */
  revealing: boolean;
  onLayout: (dayKey: string, top: number) => void;
  children: ReactNode;
}) {
  const ref = useRef<View>(null);
  // A collapsed drawer and a hidden sidebar lay the block out with no height.
  const hasHeight = useRef(false);
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      hasHeight.current = event.nativeEvent.layout.height > 0;
      onLayout(dayKey, event.nativeEvent.layout.y);
    },
    [dayKey, onLayout],
  );
  // A block that is on screen already reports nothing new, so it's measured. One that isn't yet
  // reports its place once it is, and scrolling before then would be lost.
  useEffect(() => {
    if (revealing && hasHeight.current) ref.current?.measure((_x, y) => onLayout(dayKey, y));
  }, [dayKey, onLayout, revealing]);
  return (
    <View ref={ref} onLayout={handleLayout}>
      {children}
    </View>
  );
}

const ArchivedWorkspaceRow = memo(function ArchivedWorkspaceRow({
  row,
  iconDataUri,
  hostBadge,
  onWorkspacePress,
}: {
  row: ArchivedRow;
  iconDataUri: string | null;
  hostBadge: HostBadgeModel | null;
  onWorkspacePress?: () => void;
}) {
  const { t } = useTranslation();
  const { workspace } = row;
  const label = workspace.name;

  // Opened through its agent, like History does, so the archived view lands on the latest thread.
  const handlePress = useCallback(() => {
    onWorkspacePress?.();
    navigateToAgent({
      serverId: workspace.serverId,
      agentId: workspace.agentId,
      workspaceId: workspace.workspaceId,
      pin: true,
    });
  }, [onWorkspacePress, workspace.agentId, workspace.serverId, workspace.workspaceId]);
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  const selected =
    activeWorkspaceSelection?.serverId === workspace.serverId &&
    activeWorkspaceSelection?.workspaceId === workspace.workspaceId;
  const { unarchive, pending } = useWorkspaceUnarchive({
    serverId: workspace.serverId,
    workspaceId: workspace.workspaceId,
    agentId: workspace.agentId,
  });
  const { deleteWorkspace, pending: deletePending } = useWorkspaceDelete({
    serverId: workspace.serverId,
    workspaceId: workspace.workspaceId,
    projectId: workspace.projectId,
    name: label,
  });
  const anyPending = pending || deletePending;
  const renderIcon = useCallback(
    (isHovered: boolean) => {
      let badgeBackdrop: "surfaceSidebar" | "surfaceSidebarHover" | "surfaceSidebarSelected" =
        "surfaceSidebar";
      if (selected) badgeBackdrop = "surfaceSidebarSelected";
      else if (isHovered) badgeBackdrop = "surfaceSidebarHover";
      return (
        <>
          <ProjectIconView
            iconDataUri={iconDataUri}
            initial={projectIconPlaceholderLabelFromDisplayName(workspace.projectName)
              .charAt(0)
              .toUpperCase()}
            projectViewKey={row.projectViewKey}
            size={ICON_SIZE.md}
            textStyle={styles.iconFallbackText}
          />
          {hostBadge ? (
            <HostCornerBadge
              badge={hostBadge}
              size={HOST_BADGE_SIZE}
              backdrop={badgeBackdrop}
              style={styles.hostBadgePosition}
              testID={`sidebar-archived-host-badge-${workspace.key}`}
            />
          ) : null}
        </>
      );
    },
    [hostBadge, iconDataUri, row.projectViewKey, selected, workspace.key, workspace.projectName],
  );
  const renderActions = useCallback(
    () => (
      <>
        <SidebarDrawerRowAction
          renderIcon={renderDeleteIcon}
          label="Delete workspace"
          pending={deletePending}
          disabled={anyPending}
          onPress={deleteWorkspace}
          testID={`sidebar-archived-delete-${workspace.key}`}
        />
        <SidebarDrawerRowAction
          renderIcon={renderUnarchiveIcon}
          label={t("workspace.route.recovery.unarchiveAction")}
          pending={pending}
          disabled={anyPending}
          onPress={unarchive}
          testID={`sidebar-archived-unarchive-${workspace.key}`}
        />
      </>
    ),
    [anyPending, deletePending, deleteWorkspace, pending, t, unarchive, workspace.key],
  );

  const renderTrailing = useCallback(
    () => <ArchivedTimestamp archivedAt={workspace.archivedAt} />,
    [workspace.archivedAt],
  );

  return (
    <SidebarFlipRow flipKey={`archived:${row.workspace.key}`}>
      <SidebarDrawerRow
        renderIcon={renderIcon}
        label={label}
        renderTrailing={renderTrailing}
        renderActions={renderActions}
        actionsPending={anyPending}
        selected={selected}
        onPress={handlePress}
        accessibilityLabel={`${workspace.projectName}, ${label}, archived`}
        testID={`sidebar-archived-row-${row.workspace.key}`}
      />
    </SidebarFlipRow>
  );
});

function renderDeleteIcon({ hovered }: { hovered?: boolean }) {
  return (
    <ThemedTrash2
      size={ICON_SIZE.sm}
      uniProps={hovered ? foregroundColorMapping : foregroundMutedColorMapping}
    />
  );
}

function renderUnarchiveIcon({ hovered }: { hovered?: boolean }) {
  return (
    <ThemedArchiveRestore
      size={ICON_SIZE.sm}
      uniProps={hovered ? foregroundColorMapping : foregroundMutedColorMapping}
    />
  );
}

/**
 * The hosts' total, never below the rows on screen, since a row archived a moment ago shows up
 * before the hosts' count catches up.
 */
function formatArchivedCount(input: {
  total: number | null;
  loaded: number;
  hasMore: boolean;
  loading: boolean;
}): string {
  if (input.total !== null) return String(Math.max(input.total, input.loaded));
  if (input.loading && input.loaded === 0) return "";
  // COMPAT(archivedWorkspaceCount): added in v0.13.0, remove after 2027-04-26.
  return `${input.loaded}${input.hasMore ? "+" : ""}`;
}

/** The current time, moved along only when the day changes (within the hour after midnight). */
function useToday(): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(
    () =>
      subscribeToRelativeTimeTick("hour", () => {
        const now = new Date();
        setToday((current) => (archivedDayKey(current) === archivedDayKey(now) ? current : now));
      }),
    [],
  );
  return today;
}

/** Its own component so the minute tick re-renders only this text, like the live rows' time. */
function ArchivedTimestamp({ archivedAt }: { archivedAt: Date }) {
  return <SidebarDrawerRowTime label={useCompactTimeAgo(archivedAt)} />;
}

const styles = StyleSheet.create((theme) => ({
  // Overhangs the icon's bottom-left corner, by the same amount as the status badge on live rows.
  hostBadgePosition: {
    left: -4,
    bottom: -4,
  },
  iconFallbackText: {
    fontSize: 9,
  },
  loadingState: {
    alignItems: "center",
    paddingVertical: theme.spacing[3],
  },
}));

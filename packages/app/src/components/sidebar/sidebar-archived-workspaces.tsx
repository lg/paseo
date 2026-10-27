import { memo, type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, type PressableStateCallbackType, ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ArchiveRestore, CircleArrowDown, Trash2 } from "lucide-react-native";
import { ProjectIconView } from "@/components/project-icon-view";
import { SidebarArchivedEnd } from "@/components/sidebar/sidebar-archived-end";
import { SidebarStatusGroupHeader } from "@/components/sidebar/sidebar-status-group-header";
import { useArchivedSlide } from "@/components/sidebar/use-archived-slide";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { resolveSidebarWorkspacePrimaryLabel } from "@/components/sidebar/sidebar-workspace-title";
import { useAppSettings } from "@/hooks/use-settings";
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
import { LoadingSpinner } from "@/components/ui/loading-spinner";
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

/** Rows the stack keeps on screen when the sidebar has no room left below it. */
const VISIBLE_ROWS = 10;
const ROW_LINE_HEIGHT = 20;
const DAY_LABEL_LINE_HEIGHT = 12;
/** The day pill's vertical padding plus its 1px border. */
const DAY_PILL_INSET_Y = 2;
/** How far below the top of a day divider its line is: half the pill, which sits on the line. */
const DAY_LINE_TOP = DAY_LABEL_LINE_HEIGHT / 2 + DAY_PILL_INSET_Y;
/** A row action button's 14px icon plus its padding. */
const ACTION_BUTTON_SIZE = 18;
const ACTION_BUTTON_GAP = 2;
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
 * The archived workspaces as an "Archived" group after the status groups, collapsed until you open
 * it. Inside, each is one gray line. Pressing one opens
 * its workspace screen, which offers to unarchive it. Hovering one swaps its time for delete and
 * unarchive buttons.
 *
 * Collapsed, the header sits at the bottom of the sidebar. Expanded, the group fills the room below
 * the other groups. Toggling slides it between the two as one piece on web.
 *
 * A row's testID ends in the same workspace key as its live row, so the web row flipper slides
 * it from where the live row was into the top of this stack. Past 10 rows the stack scrolls on its
 * own, and scrolling near its end loads older History. Each day starts with a divider, "Today" or its
 * date, that sticks to the top of the stack while you scroll through that day (web only).
 */
export function SidebarArchivedWorkspaces({
  workspaces,
  hasMore,
  total,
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
  const slide = useArchivedSlide({ expanded, onToggle: toggleArchivedExpanded });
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

  if (days.length === 0) return null;

  return (
    <View
      ref={slide.sectionRef}
      style={[styles.section, expanded && styles.sectionExpanded]}
      testID="sidebar-archived-section"
    >
      <SidebarStatusGroupHeader
        label={t("sidebar.statusBucket.archived")}
        icon={archivedGroupIcon}
        count={formatArchivedCount({ total, loaded: workspaces.length, hasMore })}
        collapsed={!expanded}
        onToggle={slide.toggle}
        testID="sidebar-status-group-archived"
      />
      <ScrollView
        // Mounted while collapsed, so expanding only shows it and the slide starts at once.
        style={[styles.rows(Math.min(rowCount, VISIBLE_ROWS)), !expanded && styles.collapsedRows]}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled
        testID="sidebar-archived-rows-scroll"
      >
        {/* Each day is its own block, so its sticky divider leaves with its last row. */}
        {days.map((day) => (
          <View key={day.key}>
            <ArchivedDayDivider dayKey={day.key} label={day.label} />
            {day.rows.map((row) => (
              <ArchivedWorkspaceRow
                key={row.workspace.key}
                row={row}
                iconDataUri={iconByPlacementKey.get(row.placementKey) ?? null}
                hostBadge={resolveProjectIconHostBadge(projectIconHostBadges, row.workspace)}
                onWorkspacePress={onWorkspacePress}
              />
            ))}
          </View>
        ))}
        <SidebarArchivedEnd onVisibleChange={onEndVisibleChange} />
      </ScrollView>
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
  const {
    settings: { workspaceTitleSource },
  } = useAppSettings();
  const { t } = useTranslation();
  const { workspace } = row;
  const label = resolveSidebarWorkspacePrimaryLabel({
    workspace: { name: workspace.name, currentBranch: workspace.branch },
    workspaceTitleSource,
  });

  // Opened through its agent, like History does: the workspace screen only offers to unarchive a
  // missing workspace when the route asks for one of its agents.
  const handlePress = useCallback(() => {
    onWorkspacePress?.();
    navigateToAgent({
      serverId: workspace.serverId,
      agentId: workspace.agentId,
      workspaceId: workspace.workspaceId,
      pin: true,
    });
  }, [onWorkspacePress, workspace.agentId, workspace.serverId, workspace.workspaceId]);
  // Hover is tracked on the outer View, since the action buttons are Pressables inside the row.
  const [isHovered, setIsHovered] = useState(false);
  const handlePointerEnter = useCallback(() => setIsHovered(true), []);
  const handlePointerLeave = useCallback(() => setIsHovered(false), []);
  const { unarchive, pending } = useWorkspaceUnarchive({
    serverId: workspace.serverId,
    workspaceId: workspace.workspaceId,
  });
  const { deleteWorkspace, pending: deletePending } = useWorkspaceDelete({
    serverId: workspace.serverId,
    workspaceId: workspace.workspaceId,
    projectId: workspace.projectId,
    name: label,
  });
  const anyPending = pending || deletePending;
  const showActions = isHovered || anyPending;
  const rowStyle = useCallback(
    ({ pressed }: PressableStateCallbackType) => [
      styles.row,
      isHovered && styles.rowHovered,
      pressed && styles.rowPressed,
    ],
    [isHovered],
  );

  return (
    <View
      style={styles.rowContainer}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      <Pressable
        style={rowStyle}
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={`${workspace.projectName}, ${label}, archived`}
        testID={`sidebar-archived-row-${row.workspace.key}`}
      >
        <View style={styles.icon}>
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
              backdrop={isHovered ? "surfaceSidebarHover" : "surfaceSidebar"}
              style={styles.hostBadgePosition}
              testID={`sidebar-archived-host-badge-${workspace.key}`}
            />
          ) : null}
        </View>
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        <View style={styles.trailing}>
          <View style={showActions && styles.hidden}>
            <ArchivedTimestamp archivedAt={workspace.archivedAt} />
          </View>
          {showActions ? (
            <View style={styles.actions}>
              <RowActionButton
                renderIcon={renderDeleteIcon}
                label="Delete workspace"
                pending={deletePending}
                disabled={anyPending}
                onPress={deleteWorkspace}
                testID={`sidebar-archived-delete-${workspace.key}`}
              />
              <RowActionButton
                renderIcon={renderUnarchiveIcon}
                label={t("workspace.route.recovery.unarchiveAction")}
                pending={pending}
                disabled={anyPending}
                onPress={unarchive}
                testID={`sidebar-archived-unarchive-${workspace.key}`}
              />
            </View>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
});

function RowActionButton({
  renderIcon,
  label,
  pending,
  disabled,
  onPress,
  testID,
}: {
  renderIcon: (state: { hovered?: boolean }) => ReactNode;
  label: string;
  pending: boolean;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      hitSlop={2}
      style={actionButtonStyle}
      disabled={disabled}
      onPress={onPress}
      accessibilityLabel={label}
      testID={testID}
    >
      {pending ? (
        <ThemedLoadingSpinner size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />
      ) : (
        renderIcon
      )}
    </Pressable>
  );
}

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

function actionButtonStyle({
  hovered = false,
}: PressableStateCallbackType & { hovered?: boolean }) {
  return [styles.actionButton, hovered && styles.actionButtonHovered];
}

/**
 * The hosts' total, never below the rows on screen, since a row archived a moment ago shows up
 * before the hosts' count catches up.
 */
function formatArchivedCount(input: {
  total: number | null;
  loaded: number;
  hasMore: boolean;
}): string {
  if (input.total !== null) return String(Math.max(input.total, input.loaded));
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

/**
 * Keyed by day so the web row flipper slides it with the rows below it. Only the strip above the
 * line is opaque, so while it's stuck the rows scroll right up to the line, and the label sits on
 * top of them in a pill.
 */
function ArchivedDayDivider({ dayKey, label }: { dayKey: string; label: string }) {
  return (
    <View style={styles.dayDivider} testID={`sidebar-archived-day-${dayKey}`}>
      <View style={styles.dayLine} />
      <View style={styles.dayLabelRow} pointerEvents="none">
        <View style={styles.dayPill}>
          <Text style={styles.dayLabel} numberOfLines={1}>
            {label}
          </Text>
        </View>
      </View>
    </View>
  );
}

/** Its own component so the minute tick re-renders only this text, like the live rows' time. */
function ArchivedTimestamp({ archivedAt }: { archivedAt: Date }) {
  const label = useCompactTimeAgo(archivedAt);
  return (
    <Text style={styles.timestamp} numberOfLines={1}>
      {label}
    </Text>
  );
}

const styles = StyleSheet.create((theme) => ({
  // Collapsed, the header sits at the bottom of the sidebar, which the list's content fills.
  section: {
    marginTop: "auto",
  },
  // Expanded, it grows up to the groups instead, so the header moves up under them. The bottom
  // padding matches `statusGroupBlockExpanded` in sidebar-status-list.tsx.
  sectionExpanded: {
    flexGrow: 1,
    paddingBottom: theme.spacing[1],
  },
  // Takes the room left below the groups and scrolls inside it. With no room left it keeps up to
  // 10 rows, which the whole list then scrolls to.
  collapsedRows: {
    display: "none",
  },
  rows: (minRows: number) => ({
    flexGrow: 1,
    flexBasis: 0,
    minHeight: minRows * (ROW_LINE_HEIGHT + theme.spacing[1] * 2),
  }),
  // Only the hover target. Layout lives on the Pressable inside it.
  rowContainer: {
    position: "relative",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    // Indented under the Archived header, like `rowIndented` on live rows under a status header.
    paddingLeft: theme.spacing[2] + theme.spacing[2],
    paddingRight: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    userSelect: "none",
  },
  rowHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
  rowPressed: {
    backgroundColor: theme.colors.surface2,
  },
  icon: {
    opacity: 0.6,
  },
  // Overhangs the icon's bottom-left corner, by the same amount as the status badge on live rows.
  hostBadgePosition: {
    left: -4,
    bottom: -4,
  },
  // Holds the time and, on hover, the action buttons over it, so the row keeps its width.
  trailing: {
    minWidth: ACTION_BUTTON_SIZE * 2 + ACTION_BUTTON_GAP,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  hidden: {
    opacity: 0,
  },
  actions: {
    position: "absolute",
    right: 0,
    flexDirection: "row",
    gap: ACTION_BUTTON_GAP,
  },
  actionButton: {
    width: ACTION_BUTTON_SIZE,
    height: ACTION_BUTTON_SIZE,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 4,
  },
  // Matches the kebab on live rows.
  actionButtonHovered: {
    backgroundColor: theme.colors.surface2,
  },
  // Matches the time on live workspace rows.
  timestamp: {
    lineHeight: ROW_LINE_HEIGHT,
    color: theme.colors.foregroundExtraMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
    flexShrink: 0,
  },
  dayDivider: {
    height: DAY_LINE_TOP + 1,
    // Matches the strip above the line, so a day's first row sits as far below the line as the
    // previous day's last row sits above it. Margin keeps the gap out of the opaque sticky strip.
    marginBottom: DAY_LINE_TOP,
    justifyContent: "flex-end",
    paddingLeft: theme.spacing[2] + theme.spacing[2],
    paddingRight: theme.spacing[2],
    backgroundColor: theme.colors.surfaceSidebar,
    userSelect: "none",
    // Above the rows so the label overlaps them.
    zIndex: 1,
    _web: {
      position: "sticky",
      top: 0,
    },
  },
  dayLine: {
    height: 1,
    backgroundColor: theme.colors.border,
  },
  // Centered on the line, so the pill's lower half overlaps the row below.
  dayLabelRow: {
    position: "absolute",
    top: DAY_LINE_TOP + 0.5 - DAY_LABEL_LINE_HEIGHT / 2 - DAY_PILL_INSET_Y,
    left: 0,
    right: 0,
    alignItems: "center",
  },
  dayPill: {
    paddingHorizontal: theme.spacing[1.5],
    paddingVertical: DAY_PILL_INSET_Y - 1,
    borderWidth: 1,
    borderColor: "transparent",
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surfaceSidebar,
  },
  dayLabel: {
    color: theme.colors.foregroundExtraMuted,
    fontSize: 11,
    lineHeight: DAY_LABEL_LINE_HEIGHT,
  },
  iconFallbackText: {
    fontSize: 9,
  },
  label: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    lineHeight: ROW_LINE_HEIGHT,
  },
}));

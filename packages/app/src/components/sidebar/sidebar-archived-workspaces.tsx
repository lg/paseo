import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, type PressableStateCallbackType, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { ProjectIconView } from "@/components/project-icon-view";
import { SidebarArchivedEnd } from "@/components/sidebar/sidebar-archived-end";
import { resolveSidebarWorkspacePrimaryLabel } from "@/components/sidebar/sidebar-workspace-title";
import { useAppSettings } from "@/hooks/use-settings";
import { useCompactTimeAgo } from "@/hooks/use-time-ago";
import { createProjectIconTarget, type ProjectIconTarget } from "@/projects/icon-target";
import { useProjectIcons } from "@/projects/icons";
import { createProjectViewKey } from "@/projects/workspace-structure";
import { ICON_SIZE } from "@/styles/theme";
import { navigateToAgent } from "@/utils/navigate-to-agent";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";
import { subscribeToRelativeTimeTick } from "@/utils/relative-time-ticker";
import {
  type ArchivedWorkspace,
  archivedDayKey,
  archivedDayLabel,
} from "@/workspace/archived-workspaces";

/** Rows shown before the stack scrolls on its own. */
const VISIBLE_ROWS = 10;
const ROW_LINE_HEIGHT = 20;
const DAY_LABEL_LINE_HEIGHT = 12;
/** The day pill's vertical padding plus its 1px border. */
const DAY_PILL_INSET_Y = 2;
/** How far below the top of a day divider its line is: half the pill, which sits on the line. */
const DAY_LINE_TOP = DAY_LABEL_LINE_HEIGHT / 2 + DAY_PILL_INSET_Y;

interface ArchivedRow {
  workspace: ArchivedWorkspace;
  projectViewKey: string;
}

interface ArchivedDay {
  key: string;
  label: string;
  rows: ArchivedRow[];
}

/**
 * The archived workspaces as one gray line each at the end of the sidebar list. Pressing one opens
 * its workspace screen, which offers to unarchive it.
 *
 * A row's testID ends in the same workspace key as its live row, so the web row flipper slides
 * it from where the live row was into the top of this stack. Past 10 rows the stack scrolls on its
 * own, and scrolling near its end loads older History. Each day starts with a divider, "Today" or its
 * date, that sticks to the top of the stack while you scroll through that day (web only).
 */
export function SidebarArchivedWorkspaces({
  workspaces,
  projectIconTargets,
  onWorkspacePress,
  onEndVisibleChange,
}: {
  workspaces: readonly ArchivedWorkspace[];
  projectIconTargets: readonly ProjectIconTarget[];
  onWorkspacePress?: () => void;
  onEndVisibleChange: (visible: boolean) => void;
}) {
  const today = useToday();
  const { days, iconTargets } = useMemo(() => {
    const liveTargetByProject = new Map(
      projectIconTargets.map((target) => [`${target.serverId}:${target.projectId}`, target]),
    );
    const nextDays: ArchivedDay[] = [];
    const targets = new Map<string, ProjectIconTarget>();
    for (const workspace of workspaces) {
      const liveTarget = liveTargetByProject.get(`${workspace.serverId}:${workspace.projectId}`);
      // A project still in the sidebar keeps its view key, so the fallback icon color matches.
      const projectViewKey =
        liveTarget?.projectViewKey ??
        createProjectViewKey({
          kind: "placement",
          serverId: workspace.serverId,
          projectId: workspace.projectId,
        });
      const target =
        liveTarget ??
        createProjectIconTarget({
          projectViewKey,
          placement: {
            serverId: workspace.serverId,
            projectId: workspace.projectId,
            iconWorkingDir: workspace.iconWorkingDir,
          },
        });
      if (target) targets.set(projectViewKey, target);
      const dayKey = archivedDayKey(workspace.archivedAt);
      let day = nextDays[nextDays.length - 1];
      if (day?.key !== dayKey) {
        day = { key: dayKey, label: archivedDayLabel(workspace.archivedAt, today), rows: [] };
        nextDays.push(day);
      }
      day.rows.push({ workspace, projectViewKey });
    }
    return { days: nextDays, iconTargets: [...targets.values()] };
  }, [projectIconTargets, today, workspaces]);

  const iconByProjectViewKey = useProjectIcons({ projects: iconTargets });

  if (days.length === 0) return null;

  return (
    <View style={styles.section} testID="sidebar-archived-section">
      <ScrollView
        style={styles.rows}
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
                iconDataUri={iconByProjectViewKey.get(row.projectViewKey) ?? null}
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
  onWorkspacePress,
}: {
  row: ArchivedRow;
  iconDataUri: string | null;
  onWorkspacePress?: () => void;
}) {
  const {
    settings: { workspaceTitleSource },
  } = useAppSettings();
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
  const rowStyle = useCallback(
    ({ hovered = false, pressed }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.row,
      hovered && styles.rowHovered,
      pressed && styles.rowPressed,
    ],
    [],
  );

  return (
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
      </View>
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
      <ArchivedTimestamp archivedAt={workspace.archivedAt} />
    </Pressable>
  );
});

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
  // Sits at the bottom of a short list and grows upward as workspaces are archived.
  section: {
    marginTop: "auto",
    paddingTop: theme.spacing[2],
  },
  // Older rows scroll inside the stack, so it never takes more than this from the sidebar.
  rows: {
    flexGrow: 0,
    maxHeight: VISIBLE_ROWS * (ROW_LINE_HEIGHT + theme.spacing[1] * 2),
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    paddingLeft: theme.spacing[2],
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
    justifyContent: "flex-end",
    paddingHorizontal: theme.spacing[2],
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

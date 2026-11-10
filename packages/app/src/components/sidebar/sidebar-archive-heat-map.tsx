import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { type PressableStateCallbackType, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import type {
  ArchiveActivity,
  ArchiveActivityDay,
  ArchiveActivityLevel,
} from "@/workspace/archive-activity";
import { archivedDayLabel } from "@/workspace/archived-workspaces";

// Cells grow with the sidebar up to this size, and shrink with it below.
const MAX_CELL_SIZE = 14;
const CELL_GAP = 3;
const WEEKDAY_WIDTH = 30;
const WEEKDAY_GAP = 6;
// One color in five strengths, like GitHub's chart without the green. A day with no archives is a
// faint outline of the grid, and a single archive already reads as a shade.
const LEVEL_OPACITY: Record<ArchiveActivityLevel, number> = {
  0: 0.05,
  1: 0.25,
  2: 0.45,
  3: 0.7,
  4: 0.95,
};
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
// GitHub labels every other row, starting at Monday.
const LABELED_WEEKDAYS = new Set([1, 3, 5]);

/** The last three months of archived workspaces as GitHub's contribution chart. */
export function SidebarArchiveHeatMap({ activity }: { activity: ArchiveActivity }) {
  const { weeks } = activity;
  const maxWidth =
    WEEKDAY_WIDTH + WEEKDAY_GAP + weeks.length * (MAX_CELL_SIZE + CELL_GAP) - CELL_GAP;

  return (
    <View style={[styles.root, { maxWidth }]} testID="sidebar-archive-heat-map">
      <View style={styles.row}>
        <View style={styles.weekday} />
        <View style={styles.months}>
          {activity.months.map(({ column, date }) => (
            <Text
              key={column}
              numberOfLines={1}
              style={[styles.month, { left: `${(column / weeks.length) * 100}%` }]}
            >
              {date.toLocaleDateString(undefined, { month: "short" })}
            </Text>
          ))}
        </View>
      </View>
      {WEEKDAYS.map((weekday) => (
        <View key={weekday} style={styles.row}>
          <Text numberOfLines={1} style={styles.weekday}>
            {LABELED_WEEKDAYS.has(weekday)
              ? weeks[0]?.[weekday]?.date.toLocaleDateString(undefined, { weekday: "short" })
              : ""}
          </Text>
          <View style={styles.cells}>
            {weeks.map((week) => {
              // The current week stops at today, so its later rows hold a gap.
              const day = week[weekday];
              return day ? (
                <HeatMapDay key={day.key} day={day} />
              ) : (
                <View key={week[0]?.key} style={styles.cell} />
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * One day. Hovering it says how many workspaces were archived then, and pressing a day that has
 * some opens the Archived drawer and scrolls to that day.
 */
function HeatMapDay({ day }: { day: ArchiveActivityDay }) {
  const { t } = useTranslation();
  const revealArchivedDay = useSidebarCollapsedSectionsStore((state) => state.revealArchivedDay);
  const handlePress = useCallback(
    () => revealArchivedDay({ key: day.key, rowCount: day.countSince }),
    [day.countSince, day.key, revealArchivedDay],
  );
  const hasArchives = day.count > 0;
  const countLabel = hasArchives
    ? t("sidebar.noTasks.archivedCount", { count: day.count })
    : t("sidebar.noTasks.nothingArchived");
  // The same words as the day's divider in the Archived drawer.
  const dateLabel = archivedDayLabel(day.date);
  const cellStyle = useCallback(
    ({ hovered }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.cell,
      !hasArchives && styles.cellEmpty,
      hovered && styles.cellHovered,
    ],
    [hasArchives],
  );

  return (
    <Tooltip>
      <TooltipTrigger
        style={cellStyle}
        onPress={hasArchives ? handlePress : undefined}
        // Ninety tab stops would bury the rest of the sidebar. The drawer's header opens it too.
        focusable={false}
        accessibilityLabel={`${countLabel}, ${dateLabel}`}
        testID={`sidebar-archive-heat-map-day-${day.key}`}
      >
        <View style={[styles.fill, { opacity: LEVEL_OPACITY[day.level] }]} />
      </TooltipTrigger>
      <TooltipContent>
        <View style={styles.tooltip}>
          <Text style={styles.tooltipCount}>{countLabel}</Text>
          <Text style={styles.tooltipDate}>{dateLabel}</Text>
        </View>
      </TooltipContent>
    </Tooltip>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: {
    width: "100%",
    gap: CELL_GAP,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: WEEKDAY_GAP,
  },
  weekday: {
    width: WEEKDAY_WIDTH,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "right",
  },
  months: {
    flex: 1,
    height: theme.fontSize.sm,
    marginBottom: theme.spacing[1],
  },
  month: {
    position: "absolute",
    top: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: theme.fontSize.sm,
  },
  cells: {
    flex: 1,
    flexDirection: "row",
    gap: CELL_GAP,
  },
  cell: {
    flex: 1,
    aspectRatio: 1,
    borderRadius: theme.borderRadius.sm,
  },
  // Nothing to open.
  cellEmpty: {
    cursor: "auto",
  },
  // A ring in the gap between cells, at full strength whatever the day's shade.
  cellHovered: {
    outlineWidth: 1.5,
    outlineStyle: "solid",
    outlineColor: theme.colors.foreground,
    outlineOffset: 1,
  },
  fill: {
    flex: 1,
    borderRadius: theme.borderRadius.sm,
    backgroundColor: theme.colors.foreground,
  },
  tooltip: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
  },
  tooltipCount: {
    color: theme.colors.popoverForeground,
    fontSize: theme.fontSize.base,
  },
  tooltipDate: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
}));

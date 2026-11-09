import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { ArchiveActivity, ArchiveActivityLevel } from "@/workspace/archive-activity";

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
              return (
                <View
                  key={week[0]?.key}
                  style={[styles.cell, { opacity: day ? LEVEL_OPACITY[day.level] : 0 }]}
                />
              );
            })}
          </View>
        </View>
      ))}
    </View>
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
    backgroundColor: theme.colors.foreground,
  },
}));

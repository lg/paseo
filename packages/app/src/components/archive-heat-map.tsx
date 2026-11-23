import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { type PressableStateCallbackType, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isNative } from "@/constants/platform";
import { usePanelStore } from "@/stores/panel-store";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import {
  ARCHIVE_ACTIVITY_RANGES,
  type ArchiveActivity,
  type ArchiveActivityDay,
  type ArchiveActivityLevel,
  archiveActivityColumns,
} from "@/workspace/archive-activity";
import { archivedDayLabel } from "@/workspace/archived-workspaces";

// Cells grow with the screen up to this size, and shrink with it below.
const MAX_CELL_SIZE = 18;
const CELL_GAP = 3;
const WEEKDAY_WIDTH = 30;
const WEEKDAY_GAP = 6;
// One color in six strengths with light mid-tones and a higher multi-host ceiling so fixed count
// buckets (0, 1–3, 4–8, 9–15, 16–24, 25+) stay airy at low volume and darken as totals grow.
const LEVEL_OPACITY: Record<ArchiveActivityLevel, number> = {
  0: 0.04,
  1: 0.11,
  2: 0.22,
  3: 0.38,
  4: 0.62,
  5: 0.95,
};
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
// GitHub labels every other row, starting at Monday.
const LABELED_WEEKDAYS = new Set([1, 3, 5]);

/** The chart's width with its cells at full size. */
function fullWidth(columns: number): number {
  return WEEKDAY_WIDTH + WEEKDAY_GAP + columns * (MAX_CELL_SIZE + CELL_GAP) - CELL_GAP;
}

/**
 * How many days back the chart can reach in `width`: the longest range that fits with its cells at
 * full size. Three months is the least, and its cells shrink to fit. The chart stops short of the
 * range when the archives do, see `buildArchiveActivity`.
 */
export function archiveHeatMapDays(width: number): number {
  return (
    ARCHIVE_ACTIVITY_RANGES.findLast((days) => fullWidth(archiveActivityColumns(days)) <= width) ??
    ARCHIVE_ACTIVITY_RANGES[0]
  );
}

/**
 * The last months of archived workspaces as GitHub's contribution chart, on the home screen.
 *
 * Hovering a day says how many workspaces were archived then, and pressing a day that has some
 * opens the sidebar's Archived drawer and scrolls to that day. Touch has no hover, so there the
 * chart says one day under it, today to begin with. A press on another day moves to it and a
 * press on the day it says opens it.
 */
export function ArchiveHeatMap({ activity }: { activity: ArchiveActivity }) {
  const { weeks } = activity;
  const isCompact = useIsCompactFormFactor();
  const opensOnSecondPress = isNative || isCompact;
  const [pressedKey, setPressedKey] = useState<string | null>(null);
  const revealArchivedDay = useSidebarCollapsedSectionsStore((state) => state.revealArchivedDay);
  const openAgentListForLayout = usePanelStore((state) => state.openAgentListForLayout);
  // Touch starts on today, the chart's last day, and returns to it once a pressed day has opened,
  // or when less room shortens the chart to after that day.
  const selectedDay = opensOnSecondPress
    ? (weeks.flat().find((day) => day.key === pressedKey) ?? weeks.at(-1)?.at(-1))
    : undefined;
  const selectedKey = selectedDay?.key;
  const handleDayPress = useCallback(
    (day: ArchiveActivityDay) => {
      if (opensOnSecondPress && day.key !== selectedKey) {
        setPressedKey(day.key);
        return;
      }
      if (day.count === 0) return;
      setPressedKey(null);
      revealArchivedDay({ key: day.key, rowCount: day.countSince });
      openAgentListForLayout({ isCompact });
    },
    [isCompact, openAgentListForLayout, opensOnSecondPress, revealArchivedDay, selectedKey],
  );
  const maxWidth = fullWidth(weeks.length);

  return (
    <View style={[styles.root, { maxWidth }]} testID="archive-heat-map">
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
                <HeatMapDay
                  key={day.key}
                  day={day}
                  selected={day.key === selectedKey}
                  // A day without archives has nothing to open, but a touch can still ask about it.
                  onPress={opensOnSecondPress || day.count > 0 ? handleDayPress : undefined}
                />
              ) : (
                <View key={week[0]?.key} style={styles.cell} />
              );
            })}
          </View>
        </View>
      ))}
      {opensOnSecondPress ? (
        <View style={styles.caption} testID="archive-heat-map-caption">
          {selectedDay ? <DayLabel day={selectedDay} /> : null}
        </View>
      ) : null}
    </View>
  );
}

function useDayLabels(day: ArchiveActivityDay): { count: string; date: string } {
  const { t } = useTranslation();
  return {
    count:
      day.count > 0
        ? t("sidebar.noTasks.archivedCount", { count: day.count })
        : t("sidebar.noTasks.nothingArchived"),
    // The same words as the day's divider in the Archived drawer.
    date: archivedDayLabel(day.date),
  };
}

function DayLabel({ day, inTooltip = false }: { day: ArchiveActivityDay; inTooltip?: boolean }) {
  const labels = useDayLabels(day);
  return (
    <>
      <Text style={[styles.labelCount, inTooltip && styles.labelCountInTooltip]}>
        {labels.count}
      </Text>
      <Text style={styles.labelDate}>{labels.date}</Text>
    </>
  );
}

function HeatMapDay({
  day,
  selected,
  onPress,
}: {
  day: ArchiveActivityDay;
  selected: boolean;
  onPress: ((day: ArchiveActivityDay) => void) | undefined;
}) {
  const labels = useDayLabels(day);
  const handlePress = useCallback(() => onPress?.(day), [day, onPress]);
  const pressable = onPress !== undefined;
  const cellStyle = useCallback(
    ({ hovered }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.cell,
      !pressable && styles.cellInert,
      (hovered || selected) && styles.cellRinged,
    ],
    [pressable, selected],
  );

  return (
    <Tooltip>
      <TooltipTrigger
        style={cellStyle}
        onPress={pressable ? handlePress : undefined}
        // A tab stop per day would bury the rest of the screen. The drawer's header opens it too.
        focusable={false}
        accessibilityLabel={`${labels.count}, ${labels.date}`}
        testID={`archive-heat-map-day-${day.key}`}
      >
        <View style={[styles.fill, { opacity: LEVEL_OPACITY[day.level] }]} />
      </TooltipTrigger>
      <TooltipContent>
        <View style={styles.label}>
          <DayLabel day={day} inTooltip />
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
  cellInert: {
    cursor: "auto",
  },
  // A ring in the gap between cells, at full strength whatever the day's shade.
  cellRinged: {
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
  label: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
  },
  // Under the cells, clear of the weekday labels. Out of the flow, so a press doesn't move the chart.
  caption: {
    position: "absolute",
    top: "100%",
    left: WEEKDAY_WIDTH + WEEKDAY_GAP,
    right: 0,
    flexDirection: "row",
    justifyContent: "center",
    gap: theme.spacing[1.5],
    marginTop: theme.spacing[3],
  },
  labelCount: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  labelCountInTooltip: {
    color: theme.colors.popoverForeground,
  },
  labelDate: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
}));

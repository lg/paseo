import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Animated, Easing, type PressableStateCallbackType, Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { StyleSheet } from "react-native-unistyles";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isNative } from "@/constants/platform";
import { usePanelStore } from "@/stores/panel-store";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { inlineUnistylesStyle } from "@/styles/unistyles-inline-style";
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
const CELL_FADE_MS = 280;
const SHEET_EXPAND_MS = 320;
// Breathing room around the clipped grid viewport while expanding so hover rings and the rightmost
// month label never clip while earlier columns slide out from the left edge.
const EXPAND_CLIP_RIGHT_PAD = 24;
const EXPAND_CLIP_VERTICAL_PAD = 4;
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

/** The cells' width at full size. */
function gridWidth(columns: number): number {
  return columns * (MAX_CELL_SIZE + CELL_GAP) - CELL_GAP;
}

/** The chart's width with its cells at full size. */
function fullWidth(columns: number): number {
  return WEEKDAY_WIDTH + WEEKDAY_GAP + gridWidth(columns);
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
  const reduceMotion = useReducedMotion();
  const opensOnSecondPress = isNative || isCompact;
  const [pressedKey, setPressedKey] = useState<string | null>(null);
  const revealArchivedDay = useSidebarCollapsedSectionsStore((state) => state.revealArchivedDay);
  const openAgentListForLayout = usePanelStore((state) => state.openAgentListForLayout);
  // Newly mounted cells and month labels only fade in after the chart's initial render, so the
  // empty sheet (or a warm cached sheet) appears immediately on mount without flashing blank.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
  }, []);

  const targetMaxWidth = fullWidth(weeks.length);
  const [animatedMaxWidth] = useState(() => new Animated.Value(targetMaxWidth));
  const [prevColumns, setPrevColumns] = useState(weeks.length);
  const [expanding, setExpanding] = useState(false);
  // Flip `expanding` synchronously before paint when columns are prepended on the left, so the
  // existing columns stay at full cell size instead of squishing for one frame.
  if (weeks.length !== prevColumns) {
    setPrevColumns(weeks.length);
    setExpanding(weeks.length > prevColumns && !reduceMotion);
  }
  const previousAnimatedColumnsRef = useRef(weeks.length);
  useEffect(() => {
    const previousColumns = previousAnimatedColumnsRef.current;
    previousAnimatedColumnsRef.current = weeks.length;
    if (reduceMotion || weeks.length <= previousColumns) {
      animatedMaxWidth.stopAnimation();
      animatedMaxWidth.setValue(targetMaxWidth);
      setExpanding(false);
      return;
    }
    const animation = Animated.timing(animatedMaxWidth, {
      toValue: targetMaxWidth,
      duration: SHEET_EXPAND_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    animation.start(({ finished }) => {
      if (finished) setExpanding(false);
    });
    return () => animation.stop();
  }, [animatedMaxWidth, reduceMotion, targetMaxWidth, weeks.length]);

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
  const fadeInNewItems = mountedRef.current;

  return (
    <Animated.View style={[styles.root, { maxWidth: animatedMaxWidth }]} testID="archive-heat-map">
      <View style={styles.body}>
        <View style={styles.weekdayRail}>
          <View style={styles.months} />
          <View style={styles.weekdayRows}>
            {WEEKDAYS.map((weekday) => (
              <View key={weekday} style={styles.weekdaySlot}>
                <Text numberOfLines={1} style={styles.weekday}>
                  {LABELED_WEEKDAYS.has(weekday)
                    ? weeks[0]?.[weekday]?.date.toLocaleDateString(undefined, { weekday: "short" })
                    : ""}
                </Text>
              </View>
            ))}
          </View>
        </View>
        <View style={[styles.gridViewport, expanding && styles.gridViewportExpanding]}>
          <View
            style={[
              styles.gridTrack,
              expanding && inlineUnistylesStyle({ width: gridWidth(weeks.length) }),
            ]}
          >
            <View style={styles.months}>
              {activity.months.map(({ column, date }) => (
                <HeatMapMonth
                  key={`${date.getFullYear()}-${date.getMonth()}`}
                  label={date.toLocaleDateString(undefined, { month: "short" })}
                  leftPercent={(column / weeks.length) * 100}
                  fadeInOnMount={fadeInNewItems}
                  reduceMotion={reduceMotion}
                />
              ))}
            </View>
            {WEEKDAYS.map((weekday) => (
              <View key={weekday} style={styles.cells}>
                {weeks.map((week) => {
                  // The current week stops at today, so its later rows hold a gap.
                  const day = week[weekday];
                  return day ? (
                    <HeatMapDay
                      key={day.key}
                      day={day}
                      selected={day.key === selectedKey}
                      fadeInOnMount={fadeInNewItems}
                      reduceMotion={reduceMotion}
                      // A day without archives has nothing to open, but a touch can still ask about it.
                      onPress={opensOnSecondPress || day.count > 0 ? handleDayPress : undefined}
                    />
                  ) : (
                    <View key={week[0]?.key} style={styles.cell} />
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      </View>
      {opensOnSecondPress ? (
        <View style={styles.caption} testID="archive-heat-map-caption">
          {selectedDay ? <DayLabel day={selectedDay} /> : null}
        </View>
      ) : null}
    </Animated.View>
  );
}

function HeatMapMonth({
  label,
  leftPercent,
  fadeInOnMount,
  reduceMotion,
}: {
  label: string;
  leftPercent: number;
  fadeInOnMount: boolean;
  reduceMotion: boolean;
}) {
  const [shouldFadeIn] = useState(() => fadeInOnMount && !reduceMotion);
  const [opacity] = useState(() => new Animated.Value(shouldFadeIn ? 0 : 1));

  useEffect(() => {
    if (!shouldFadeIn) return;
    if (reduceMotion) {
      opacity.stopAnimation();
      opacity.setValue(1);
      return;
    }
    const animation = Animated.timing(opacity, {
      toValue: 1,
      duration: CELL_FADE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [opacity, reduceMotion, shouldFadeIn]);

  return (
    <Animated.Text
      numberOfLines={1}
      style={[
        styles.month,
        inlineUnistylesStyle({ left: `${leftPercent}%` as `${number}%` }),
        { opacity },
      ]}
    >
      {label}
    </Animated.Text>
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
  fadeInOnMount,
  reduceMotion,
  onPress,
}: {
  day: ArchiveActivityDay;
  selected: boolean;
  fadeInOnMount: boolean;
  reduceMotion: boolean;
  onPress: ((day: ArchiveActivityDay) => void) | undefined;
}) {
  const labels = useDayLabels(day);
  const handlePress = useCallback(() => onPress?.(day), [day, onPress]);
  const pressable = onPress !== undefined;
  const targetOpacity = LEVEL_OPACITY[day.level];
  const initialOpacity = fadeInOnMount && !reduceMotion ? 0 : targetOpacity;
  const [opacity] = useState(() => new Animated.Value(initialOpacity));
  const lastTargetRef = useRef(initialOpacity);

  useEffect(() => {
    if (lastTargetRef.current === targetOpacity) return;
    lastTargetRef.current = targetOpacity;
    if (reduceMotion) {
      opacity.stopAnimation();
      opacity.setValue(targetOpacity);
      return;
    }
    const animation = Animated.timing(opacity, {
      toValue: targetOpacity,
      duration: CELL_FADE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [opacity, reduceMotion, targetOpacity]);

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
        <Animated.View style={[styles.fill, { opacity }]} />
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
  },
  body: {
    flexDirection: "row",
    gap: WEEKDAY_GAP,
  },
  weekdayRail: {
    width: WEEKDAY_WIDTH,
    flexShrink: 0,
    gap: CELL_GAP,
  },
  weekdayRows: {
    flex: 1,
    gap: CELL_GAP,
  },
  weekdaySlot: {
    flex: 1,
    justifyContent: "center",
  },
  weekday: {
    width: WEEKDAY_WIDTH,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "right",
  },
  gridViewport: {
    flex: 1,
    minWidth: 0,
    alignItems: "flex-end",
  },
  gridViewportExpanding: {
    overflow: "hidden",
    paddingRight: EXPAND_CLIP_RIGHT_PAD,
    marginRight: -EXPAND_CLIP_RIGHT_PAD,
    paddingVertical: EXPAND_CLIP_VERTICAL_PAD,
    marginVertical: -EXPAND_CLIP_VERTICAL_PAD,
  },
  gridTrack: {
    width: "100%",
    gap: CELL_GAP,
  },
  months: {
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
    width: "100%",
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

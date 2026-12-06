import type { AggregatedSchedule } from "@/schedules/aggregated-schedules";
import {
  expandMultiTimeCronCycle,
  formatShortTime,
  getZonedDateParts,
  resolveScheduleTitle,
  SCHEDULE_DISPLAY_TIMEZONE,
  scheduleTimeZoneSuffix,
  type ZonedDateParts,
} from "@/utils/schedule-format";

/** Within this many days a run shows its weekday, past it its date. */
const WEEKDAY_RANGE_DAYS = 6;
const MS_PER_DAY = 86_400_000;
const SHORT_DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const SHORT_MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * The schedules the Scheduled drawer lists: active ones soonest first, then the paused ones by
 * title. Finished and expired schedules are left out.
 */
export function listScheduledForSidebar(
  schedules: readonly AggregatedSchedule[],
  now: Date,
): AggregatedSchedule[] {
  const active: AggregatedSchedule[] = [];
  const paused: AggregatedSchedule[] = [];
  for (const schedule of schedules) {
    if (schedule.status === "completed" || isExpired(schedule, now)) continue;
    (schedule.status === "paused" ? paused : active).push(schedule);
  }
  active.sort((left, right) => nextRunTime(left) - nextRunTime(right));
  paused.sort((left, right) =>
    resolveScheduleTitle(left).localeCompare(resolveScheduleTitle(right)),
  );
  return [...active, ...paused];
}

export type SidebarScheduledItem<TWorkspace> =
  | { kind: "schedule"; schedule: AggregatedSchedule }
  | { kind: "snooze"; workspace: TWorkspace };

/**
 * Everything the Scheduled drawer lists: active schedules and timed snoozed workspaces in one line
 * soonest first, then indefinite PR-waiting snoozes, then the paused schedules.
 */
export function listScheduledItemsForSidebar<
  TWorkspace extends {
    workspaceKey?: string;
    snoozedUntil: string | null;
    changeRequestSnooze?: { wokeAt?: string | null } | null;
    scheduleSnooze?: { wokeAt?: string | null } | null;
  },
>(
  schedules: readonly AggregatedSchedule[],
  snoozed: readonly TWorkspace[],
  now: Date,
  options?: {
    hiddenScheduleKeys?: ReadonlySet<string>;
    heartbeatsByWorkspaceKey?: ReadonlyMap<string, readonly AggregatedSchedule[]>;
  },
): SidebarScheduledItem<TWorkspace>[] {
  const hiddenKeys = options?.hiddenScheduleKeys;
  const heartbeatsByWorkspaceKey = options?.heartbeatsByWorkspaceKey;
  const visibleSchedules = hiddenKeys
    ? schedules.filter((schedule) => !hiddenKeys.has(`${schedule.serverId}:${schedule.id}`))
    : schedules;
  const listed = listScheduledForSidebar(visibleSchedules, now);
  const timedSnoozed: Array<{ item: SidebarScheduledItem<TWorkspace>; at: number }> = [];
  const waitingSnoozed: SidebarScheduledItem<TWorkspace>[] = [];
  for (const workspace of snoozed) {
    const isWaitingOnPr = Boolean(
      workspace.changeRequestSnooze && !workspace.changeRequestSnooze.wokeAt,
    );
    const isWaitingOnSchedule = Boolean(
      workspace.scheduleSnooze && !workspace.scheduleSnooze.wokeAt,
    );
    let at = Number.NaN;
    if (isWaitingOnSchedule) {
      const heartbeats = workspace.workspaceKey
        ? heartbeatsByWorkspaceKey?.get(workspace.workspaceKey)
        : undefined;
      const activeHeartbeat = heartbeats?.find(
        (item) => item.status === "active" && item.nextRunAt,
      );
      at = activeHeartbeat?.nextRunAt ? Date.parse(activeHeartbeat.nextRunAt) : Number.NaN;
    } else if (!isWaitingOnPr) {
      at = Date.parse(workspace.snoozedUntil ?? "");
    }
    if (Number.isFinite(at)) {
      timedSnoozed.push({ item: { kind: "snooze" as const, workspace }, at });
    } else {
      waitingSnoozed.push({ kind: "snooze" as const, workspace });
    }
  }
  const timed = [
    ...listed
      .filter((schedule) => schedule.status !== "paused")
      .map((schedule) => ({
        item: { kind: "schedule" as const, schedule },
        at: nextRunTime(schedule),
      })),
    ...timedSnoozed,
  ].sort((left, right) => left.at - right.at);
  return [
    ...timed.map(({ item }) => item),
    ...waitingSnoozed,
    ...listed
      .filter((schedule) => schedule.status === "paused")
      .map((schedule) => ({ kind: "schedule" as const, schedule })),
  ];
}

interface FormattedRunSlot {
  dayGroupKey: string;
  hasTime: boolean;
  fullText: string;
  sameDayText: string;
}

function buildFormattedRunSlot(
  runsAt: Date,
  now: Date,
  nowParts: ZonedDateParts,
  nowDayNumber: number,
): FormattedRunSlot | null {
  const runParts = getZonedDateParts(runsAt, SCHEDULE_DISPLAY_TIMEZONE);
  if (!runParts) return null;

  const time = formatShortTime(runParts.hour, runParts.minute);
  const runDayNumber = Date.UTC(runParts.year, runParts.month - 1, runParts.day) / MS_PER_DAY;
  const dayDiff = runDayNumber - nowDayNumber;

  if (runsAt <= now || dayDiff === 0) {
    return { dayGroupKey: "today", hasTime: true, fullText: time, sameDayText: time };
  }
  if (dayDiff > 0 && dayDiff <= WEEKDAY_RANGE_DAYS) {
    return {
      dayGroupKey: String(runDayNumber),
      hasTime: true,
      fullText: `${SHORT_DAY_NAMES[runParts.weekday]} ${time}`,
      sameDayText: time,
    };
  }
  const month = SHORT_MONTH_NAMES[runParts.month - 1];
  const dateText =
    runParts.year === nowParts.year
      ? `${month} ${runParts.day}`
      : `${month} ${runParts.day}, ${runParts.year}`;
  return {
    dayGroupKey: `date:${runDayNumber}`,
    hasTime: false,
    fullText: dateText,
    sameDayText: dateText,
  };
}

/**
 * When a schedule next runs in PT, as short as the row's time slot: "9:30am" today (or overdue),
 * "Mon 9:30am" within the week, "Nov 12" after that. Appends "PT" when the device is not in PT.
 */
export function formatScheduledRunTime(
  nextRunAt: string | null,
  now: Date,
  deviceTimeZone?: string,
): string {
  if (!nextRunAt) return "";
  const runsAt = new Date(nextRunAt);
  if (Number.isNaN(runsAt.getTime())) return "";
  const nowParts = getZonedDateParts(now, SCHEDULE_DISPLAY_TIMEZONE);
  if (!nowParts) return "";
  const nowDayNumber = Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day) / MS_PER_DAY;
  const slot = buildFormattedRunSlot(runsAt, now, nowParts, nowDayNumber);
  if (!slot) return "";
  return slot.hasTime ? `${slot.fullText}${scheduleTimeZoneSuffix(deviceTimeZone)}` : slot.fullText;
}

export type ScheduledRunTimeSource = Pick<
  AggregatedSchedule,
  "status" | "nextRunAt" | "cadence" | "maxRuns" | "expiresAt"
>;

/**
 * Formats all upcoming run times for a workspace's active heartbeats in PT, soonest first:
 * "4pm", "4pm, 8pm", "4pm, Sun 9am, 5pm". Dedupes identical times, omits repeated weekdays on the
 * same day, and appends "PT" once per time run when the device is not in PT.
 */
export function formatScheduledRunTimes(
  schedules: readonly ScheduledRunTimeSource[],
  now: Date,
  deviceTimeZone?: string,
): string {
  const runDates: Date[] = [];
  for (const schedule of schedules) {
    if (schedule.status !== "active" || !schedule.nextRunAt) continue;
    const nextDate = new Date(schedule.nextRunAt);
    if (Number.isNaN(nextDate.getTime())) continue;
    runDates.push(nextDate);
    if (schedule.maxRuns !== 1 && schedule.cadence.type === "cron") {
      runDates.push(
        ...expandMultiTimeCronCycle(schedule.cadence, nextDate, {
          maxTotal: schedule.maxRuns,
          expiresAt: schedule.expiresAt,
        }),
      );
    }
  }
  if (runDates.length === 0) return "";
  runDates.sort((left, right) => left.getTime() - right.getTime());

  const nowParts = getZonedDateParts(now, SCHEDULE_DISPLAY_TIMEZONE);
  if (!nowParts) return "";
  const nowDayNumber = Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day) / MS_PER_DAY;

  const uniqueSlots: FormattedRunSlot[] = [];
  const seen = new Set<string>();
  for (const runsAt of runDates) {
    const slot = buildFormattedRunSlot(runsAt, now, nowParts, nowDayNumber);
    if (!slot) continue;
    const key = `${slot.dayGroupKey}:${slot.fullText}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueSlots.push(slot);
  }
  if (uniqueSlots.length === 0) return "";

  const tzSuffix = scheduleTimeZoneSuffix(deviceTimeZone);
  return uniqueSlots
    .map((slot, index) => {
      const prev = index > 0 ? uniqueSlots[index - 1] : null;
      const next = index + 1 < uniqueSlots.length ? uniqueSlots[index + 1] : null;
      const text =
        prev && slot.hasTime && prev.dayGroupKey === slot.dayGroupKey
          ? slot.sameDayText
          : slot.fullText;
      return tzSuffix && slot.hasTime && (!next || !next.hasTime) ? `${text}${tzSuffix}` : text;
    })
    .join(", ");
}

function nextRunTime(schedule: AggregatedSchedule): number {
  const time = schedule.nextRunAt ? Date.parse(schedule.nextRunAt) : Number.NaN;
  return Number.isFinite(time) ? time : 0;
}

function isExpired(schedule: AggregatedSchedule, now: Date): boolean {
  if (!schedule.expiresAt) return false;
  const expiresAt = Date.parse(schedule.expiresAt);
  return Number.isFinite(expiresAt) && expiresAt <= now.getTime();
}

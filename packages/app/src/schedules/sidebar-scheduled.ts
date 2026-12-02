import type { AggregatedSchedule } from "@/schedules/aggregated-schedules";
import {
  formatShortTime,
  getZonedDateParts,
  resolveScheduleTitle,
  SCHEDULE_DISPLAY_TIMEZONE,
  scheduleTimeZoneSuffix,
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
  const runParts = getZonedDateParts(runsAt, SCHEDULE_DISPLAY_TIMEZONE);
  const nowParts = getZonedDateParts(now, SCHEDULE_DISPLAY_TIMEZONE);
  if (!runParts || !nowParts) return "";

  const time = `${formatShortTime(runParts.hour, runParts.minute)}${scheduleTimeZoneSuffix(deviceTimeZone)}`;
  const runDayNumber = Date.UTC(runParts.year, runParts.month - 1, runParts.day) / MS_PER_DAY;
  const nowDayNumber = Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day) / MS_PER_DAY;
  const dayDiff = runDayNumber - nowDayNumber;

  if (runsAt <= now || dayDiff === 0) return time;
  if (dayDiff > 0 && dayDiff <= WEEKDAY_RANGE_DAYS) {
    return `${SHORT_DAY_NAMES[runParts.weekday]} ${time}`;
  }
  const month = SHORT_MONTH_NAMES[runParts.month - 1];
  return runParts.year === nowParts.year
    ? `${month} ${runParts.day}`
    : `${month} ${runParts.day}, ${runParts.year}`;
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

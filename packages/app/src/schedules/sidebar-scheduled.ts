import type { AggregatedSchedule } from "@/schedules/aggregated-schedules";
import { resolveScheduleTitle } from "@/utils/schedule-format";
import { archivedDayKey } from "@/workspace/archived-workspaces";

/** Within this many days a run shows its weekday, past it its date. */
const WEEKDAY_RANGE_DAYS = 6;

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
 * When a schedule next runs, as short as the row's time slot: "9:30 AM" today (or overdue),
 * "Mon 9:30 AM" within the week, "Nov 12" after that.
 */
export function formatScheduledRunTime(nextRunAt: string | null, now: Date): string {
  if (!nextRunAt) return "";
  const runsAt = new Date(nextRunAt);
  if (Number.isNaN(runsAt.getTime())) return "";
  const time = runsAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (runsAt <= now || archivedDayKey(runsAt) === archivedDayKey(now)) return time;
  const weekdayLimit = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + WEEKDAY_RANGE_DAYS + 1,
  );
  if (runsAt < weekdayLimit) {
    return `${runsAt.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  }
  return runsAt.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(runsAt.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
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

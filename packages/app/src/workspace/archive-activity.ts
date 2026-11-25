import { archivedDayKey } from "@/workspace/archived-workspaces";

/**
 * How far back the heat map can reach: three, six and twelve months, shortest first. The chart
 * starts on the Sunday on or before that many days ago.
 */
export const ARCHIVE_ACTIVITY_RANGES = [90, 182, 364] as const;

/** The most days without archives the chart reaches back past its first one, about a month. */
const EMPTY_LEAD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The most week columns a range takes, which is when it starts on a Saturday. */
export function archiveActivityColumns(days: number): number {
  return Math.ceil((days + 7) / 7);
}

/** The local Sunday that starts a `days`-day chart ending on `today`. */
export function archiveActivityWindowStart(today: Date, days: number): Date {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
  start.setDate(start.getDate() - start.getDay());
  return start;
}

export type ArchiveActivityLevel = 0 | 1 | 2 | 3 | 4 | 5;

function archiveActivityLevel(count: number): ArchiveActivityLevel {
  if (count <= 0) return 0;
  if (count <= 3) return 1;
  if (count <= 8) return 2;
  if (count <= 15) return 3;
  if (count <= 24) return 4;
  return 5;
}

export interface ArchiveActivityDay {
  key: string;
  date: Date;
  count: number;
  /** Archives from this day through today: the rows the Archived drawer lists down to its end. */
  countSince: number;
  level: ArchiveActivityLevel;
}

export interface ArchiveActivity {
  /** Week columns, Sunday to Saturday. The current week stops at today. */
  weeks: ArchiveActivityDay[][];
  /** Columns that start a month, the way GitHub labels its chart. */
  months: { column: number; date: Date }[];
}

/**
 * Archives per local day as GitHub's contribution chart lays them out: a column per week, rows
 * Sunday to Saturday, shaded in fixed count buckets (0, 1–3, 4–8, 9–15, 16–24, 25+).
 *
 * The chart reaches `days` back at most. It stops a month before the first archive when that is
 * nearer, so room for a longer range doesn't fill with empty months, and it never reaches less
 * than the shortest range.
 */
export function buildArchiveActivity(
  archivedAt: readonly Date[],
  today: Date,
  days: number,
): ArchiveActivity {
  const lastDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let oldest = lastDay;
  for (const date of archivedAt) {
    if (date < oldest) oldest = date;
  }
  const firstDay = new Date(oldest.getFullYear(), oldest.getMonth(), oldest.getDate());
  // Rounded, since a day that changes the clocks isn't 24 hours long.
  const firstDaysAgo = Math.round((lastDay.getTime() - firstDay.getTime()) / DAY_MS);
  const reach = Math.min(
    days,
    Math.max(ARCHIVE_ACTIVITY_RANGES[0], firstDaysAgo + EMPTY_LEAD_DAYS),
  );
  const start = archiveActivityWindowStart(today, reach);
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);

  const counts = new Map<string, number>();
  for (const date of archivedAt) {
    if (date < start || date >= end) continue;
    const key = archivedDayKey(date);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const weeks: ArchiveActivityDay[][] = [];
  let countSince = [...counts.values()].reduce((total, count) => total + count, 0);
  for (let offset = 0; ; offset += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
    if (date >= end) break;
    if (date.getDay() === 0) weeks.push([]);
    const key = archivedDayKey(date);
    const count = counts.get(key) ?? 0;
    const level = archiveActivityLevel(count);
    weeks[weeks.length - 1]?.push({ key, date, count, countSince, level });
    countSince -= count;
  }

  const months: ArchiveActivity["months"] = [];
  weeks.forEach((week, column) => {
    const first = week[0];
    if (!first) return;
    const previous = weeks[column - 1]?.[0];
    if (previous && previous.date.getMonth() === first.date.getMonth()) return;
    // A label needs two columns of room, so the first column's gives way to a month right after it.
    if (column === 1) months.pop();
    months.push({ column, date: first.date });
  });

  return { weeks, months };
}

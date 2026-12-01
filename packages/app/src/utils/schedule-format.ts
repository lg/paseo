import type { ScheduleCadence, ScheduleSummary } from "@getpaseo/protocol/schedule/types";
import { validateCronExpression } from "@getpaseo/protocol/schedule/cron-expression";
import { stripMarkdownToText } from "@getpaseo/protocol/agent-attention-notification";

export type IntervalUnit = "minutes" | "hours" | "days";
type CronCadence = Extract<ScheduleCadence, { type: "cron" }>;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = MS_PER_MINUTE * 60;
const MS_PER_DAY = MS_PER_HOUR * 24;

const UNIT_MS: Record<IntervalUnit, number> = {
  minutes: MS_PER_MINUTE,
  hours: MS_PER_HOUR,
  days: MS_PER_DAY,
};

const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export function isNewAgentSchedule(schedule: ScheduleSummary): boolean {
  return schedule.target.type === "new-agent";
}

export function scheduleProductName(schedule: ScheduleSummary): "Heartbeat" | "Schedule" {
  return schedule.target.type === "agent" ? "Heartbeat" : "Schedule";
}

export function resolveScheduleTitle(schedule: ScheduleSummary): string {
  const name = schedule.name?.trim();
  if (name) {
    return name;
  }
  if (schedule.target.type === "new-agent") {
    const configTitle = schedule.target.config.title?.trim();
    if (configTitle) {
      return configTitle;
    }
  }
  const firstPromptLine = schedule.prompt
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstPromptLine || `Untitled ${scheduleProductName(schedule).toLowerCase()}`;
}

function pluralize(value: number, noun: string): string {
  return value === 1 ? `1 ${noun}` : `${value} ${noun}s`;
}

export function everyMsToParts(ms: number): { value: number; unit: IntervalUnit } {
  if (!Number.isFinite(ms) || ms <= 0) {
    return { value: 1, unit: "hours" };
  }
  if (ms % MS_PER_DAY === 0) {
    return { value: ms / MS_PER_DAY, unit: "days" };
  }
  if (ms % MS_PER_HOUR === 0) {
    return { value: ms / MS_PER_HOUR, unit: "hours" };
  }
  return { value: Math.max(1, Math.round(ms / MS_PER_MINUTE)), unit: "minutes" };
}

export function partsToEveryMs(value: number, unit: IntervalUnit): number {
  const normalized = Number.isFinite(value) ? Math.max(1, Math.round(value)) : 1;
  return normalized * UNIT_MS[unit];
}

const UNIT_NOUN: Record<IntervalUnit, string> = {
  minutes: "minute",
  hours: "hour",
  days: "day",
};

function formatEvery(everyMs: number): string {
  const { value, unit } = everyMsToParts(everyMs);
  return `Every ${pluralize(value, UNIT_NOUN[unit])}`;
}

export function formatCadence(cadence: ScheduleCadence): string {
  if (cadence.type === "every") {
    return formatEvery(cadence.everyMs);
  }
  return describeCron(cadence) ?? cadence.expression;
}

/**
 * Humanize a handful of common 5-field cron shapes. Returns null when the
 * expression is valid but not one of the recognized patterns (callers fall
 * back to showing the raw expression).
 */
export function describeCron(cadence: CronCadence): string | null {
  const trimmed = cadence.expression.trim();
  if (validateCron(trimmed) !== null) {
    return null;
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = trimmed.split(/\s+/);
  const fields: CronFields = { minute, hour, dayOfMonth, month, dayOfWeek };
  const timezone = shortTimeZoneName(cadence.timezone ?? "UTC");
  for (const describe of CRON_SHAPES) {
    const label = describe(fields, timezone);
    if (label) return label;
  }
  return null;
}

interface CronFields {
  minute: string;
  hour: string;
  dayOfMonth: string;
  month: string;
  dayOfWeek: string;
}

/** The cron shapes worth naming, tried in order. Anything else shows the raw expression. */
const CRON_SHAPES: ((fields: CronFields, timezone: string) => string | null)[] = [
  // "Every minute" / "Every 5 minutes"
  ({ minute, hour, dayOfMonth, month, dayOfWeek }) => {
    if (hour !== "*" || dayOfMonth !== "*" || month !== "*" || dayOfWeek !== "*") return null;
    if (minute === "*") return "Every minute";
    const step = parseStep(minute);
    return step ? `Every ${step} minutes` : null;
  },
  // "Every hour" / "Every hour at :MM" / "Every 2 hours" / "Every 2 hours at :MM"
  ({ minute, hour, dayOfMonth, month, dayOfWeek }) => {
    if (!isLiteral(minute) || dayOfMonth !== "*" || month !== "*" || dayOfWeek !== "*") {
      return null;
    }
    const step = hour === "*" ? 1 : parseStep(hour);
    if (!step) return null;
    const every = step === 1 ? "Every hour" : `Every ${step} hours`;
    const minuteNum = Number.parseInt(minute, 10);
    return minuteNum === 0 ? every : `${every} at :${pad2(minuteNum)}`;
  },
  // "Monthly on the 15th at HH:MM"
  ({ minute, hour, dayOfMonth, month, dayOfWeek }, timezone) => {
    if (!isLiteral(minute) || !isLiteral(hour) || !isLiteral(dayOfMonth)) return null;
    if (month !== "*" || dayOfWeek !== "*") return null;
    const day = ordinal(Number.parseInt(dayOfMonth, 10));
    return `Monthly on the ${day} at ${formatCronTime(hour, minute)} ${timezone}`;
  },
  // "Daily at HH:MM" / "Weekdays at HH:MM" / "Mondays at HH:MM"
  ({ minute, hour, dayOfMonth, month, dayOfWeek }, timezone) => {
    if (!isLiteral(minute) || !isLiteral(hour) || dayOfMonth !== "*" || month !== "*") return null;
    const dayLabel = describeCronDay(dayOfWeek);
    return dayLabel ? `${dayLabel} at ${formatCronTime(hour, minute)} ${timezone}` : null;
  },
];

const shortTimeZoneNames = new Map<string, string>();

/**
 * A time zone as people say it: "PT", "ET" for zones with a common abbreviation, else the offset
 * ("GMT+1"), since names like "Spain Time" are too long for a row. English like the rest of the
 * cadence text.
 */
export function shortTimeZoneName(timeZone: string): string {
  if (timeZone === "UTC" || timeZone === "Etc/UTC") return "UTC";
  let name = shortTimeZoneNames.get(timeZone);
  if (name === undefined) {
    const generic = timeZoneNamePart(timeZone, "shortGeneric");
    name =
      generic && /^[A-Z]{1,5}$/.test(generic)
        ? generic
        : (timeZoneNamePart(timeZone, "short") ?? timeZone);
    shortTimeZoneNames.set(timeZone, name);
  }
  return name;
}

function timeZoneNamePart(
  timeZone: string,
  style: Intl.DateTimeFormatOptions["timeZoneName"],
): string | null {
  try {
    return (
      new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: style })
        .formatToParts(new Date())
        .find((part) => part.type === "timeZoneName")?.value ?? null
    );
  } catch {
    // An unknown zone, or an engine without this name style.
    return null;
  }
}

function isLiteral(field: string): boolean {
  return /^\d+$/.test(field);
}

function formatCronTime(hour: string, minute: string): string {
  return `${pad2(Number.parseInt(hour, 10))}:${pad2(Number.parseInt(minute, 10))}`;
}

function describeCronDay(dayOfWeek: string): string | null {
  if (dayOfWeek === "*") {
    return "Daily";
  }
  if (dayOfWeek === "1-5") {
    return "Weekdays";
  }
  if (dayOfWeek === "0,6" || dayOfWeek === "6,0") {
    return "Weekends";
  }
  if (/^\d$/.test(dayOfWeek)) {
    const day = DAY_NAMES[Number.parseInt(dayOfWeek, 10)];
    return day ? `${day}s` : null;
  }
  return null;
}

export function validateCron(expr: string): string | null {
  const trimmed = expr.trim();
  if (!trimmed) {
    return "Enter a cron expression";
  }

  const error = validateCronExpression(trimmed);
  return error?.replace(/^Invalid cron /, "Invalid ") ?? null;
}

// The step of a stepped field like every-N (a star, a slash and N), when it's more than 1.
function parseStep(field: string): number | null {
  const match = /^\*\/(\d+)$/.exec(field);
  const step = match ? Number.parseInt(match[1], 10) : Number.NaN;
  return step > 1 ? step : null;
}

function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  const suffix = ["th", "st", "nd", "rd"][day % 10] ?? "th";
  return `${day}${suffix}`;
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/**
 * Forward-relative description of the next run, e.g. "in 3h", "in 2d", "soon".
 * Returns "" when there is no scheduled next run.
 */
export function formatNextRun(iso: string | null): string {
  if (!iso) {
    return "";
  }
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) {
    return "";
  }

  const diffMs = target - Date.now();
  if (diffMs <= 0) {
    return "soon";
  }
  if (diffMs < MS_PER_MINUTE) {
    return "soon";
  }
  if (diffMs < MS_PER_HOUR) {
    return `in ${Math.round(diffMs / MS_PER_MINUTE)}m`;
  }
  if (diffMs < MS_PER_DAY) {
    return `in ${Math.round(diffMs / MS_PER_HOUR)}h`;
  }
  return `in ${Math.round(diffMs / MS_PER_DAY)}d`;
}

export function formatScheduleFullDate(iso: string | null): string {
  if (!iso) return "not planned";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "not planned";
  return date.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatScheduleLimits(
  schedule: Pick<ScheduleSummary, "maxRuns" | "expiresAt">,
): string | null {
  const parts: string[] = [];
  if (schedule.maxRuns !== null) {
    parts.push(schedule.maxRuns === 1 ? "Runs once" : `Up to ${schedule.maxRuns} runs`);
  }
  if (schedule.expiresAt) {
    parts.push(`Ends ${formatScheduleFullDate(schedule.expiresAt)}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function formatScheduleRunSummary(summary: string | null | undefined): string | null {
  if (!summary) return null;
  const plain = stripMarkdownToText(summary).replace(/\s+/g, " ").trim();
  return plain.length > 0 ? plain : null;
}

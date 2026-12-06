import type { ScheduleCadence, ScheduleSummary } from "@getpaseo/protocol/schedule/types";
import { validateCronExpression } from "@getpaseo/protocol/schedule/cron-expression";
import { stripMarkdownToText } from "@getpaseo/protocol/agent-attention-notification";
import { getDeviceTimeZone } from "@/utils/device-timezone";

export type IntervalUnit = "minutes" | "hours" | "days";
type CronCadence = Extract<ScheduleCadence, { type: "cron" }>;

export const SCHEDULE_DISPLAY_TIMEZONE = "America/Los_Angeles";

export interface CadenceFormatOptions {
  /** Compact phrasing for narrow sidebar rows; unrecognized/invalid crons return "Custom". */
  compact?: boolean;
  /** True when the schedule runs once (maxRuns === 1), omitting "Yearly" on date crons. */
  oneTime?: boolean;
  /** Reference instant (ISO string or Date) used to resolve PST/PDT offset when converting non-PT crons. */
  referenceDate?: string | Date | null;
  /** Device IANA time zone override (defaults to getDeviceTimeZone()). */
  deviceTimeZone?: string;
}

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

const COMPACT_WEEKDAY_CODES: Record<string, string> = {
  "1,3,5": "MWF",
  "2,4": "TuTh",
  "1,3": "MW",
  "1,5": "MF",
  "3,5": "WF",
};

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

const COMPACT_UNIT_SUFFIX: Record<IntervalUnit, string> = {
  minutes: "m",
  hours: "h",
  days: "d",
};

function formatEvery(everyMs: number, compact: boolean): string {
  const { value, unit } = everyMsToParts(everyMs);
  if (compact) {
    if (value === 1) {
      if (unit === "minutes") return "Every min";
      if (unit === "hours") return "Hourly";
      return "Daily";
    }
    return `Every ${value}${COMPACT_UNIT_SUFFIX[unit]}`;
  }
  return `Every ${pluralize(value, UNIT_NOUN[unit])}`;
}

export function formatCadence(cadence: ScheduleCadence, options?: CadenceFormatOptions): string {
  if (cadence.type === "every") {
    return formatEvery(cadence.everyMs, options?.compact === true);
  }
  const described = describeCron(cadence, options);
  if (described) {
    return described;
  }
  return options?.compact ? "Custom" : cadence.expression;
}

/**
 * Humanize common 5-field cron shapes in PT. Returns null when the expression
 * is invalid or does not fit a clean pattern (sidebar callers show "Custom",
 * detailed views fall back to the raw expression).
 */
export function describeCron(cadence: CronCadence, options?: CadenceFormatOptions): string | null {
  const trimmed = cadence.expression.trim();
  if (validateCron(trimmed) !== null) {
    return null;
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = trimmed.split(/\s+/);
  const fields: CronFields = { minute, hour, dayOfMonth, month, dayOfWeek };
  const sourceTimeZone = cadence.timezone ?? "UTC";
  const refDate = resolveReferenceDate(options?.referenceDate, fields);
  const deltaMinutes = computeTimeZoneDeltaMinutes(
    sourceTimeZone,
    SCHEDULE_DISPLAY_TIMEZONE,
    refDate,
  );
  if (deltaMinutes === null) {
    return null;
  }
  const ctx: CronDescribeContext = {
    compact: options?.compact === true,
    oneTime: options?.oneTime === true,
    deltaMinutes,
    refYear:
      getZonedDateParts(refDate, SCHEDULE_DISPLAY_TIMEZONE)?.year ?? refDate.getUTCFullYear(),
    tzSuffix: scheduleTimeZoneSuffix(options?.deviceTimeZone),
  };
  for (const describe of CRON_SHAPES) {
    const label = describe(fields, ctx);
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

interface CronDescribeContext {
  compact: boolean;
  oneTime: boolean;
  deltaMinutes: number;
  refYear: number;
  tzSuffix: string;
}

interface ShiftedTime {
  hour: number;
  minute: number;
  dayDelta: number;
}

function formatHourlyStep(step: number, compact: boolean): string {
  if (step === 1) return compact ? "Hourly" : "Every hour";
  return compact ? `Every ${step}h` : `Every ${step} hours`;
}

function formatSteppedWindow(input: {
  compactStep: string;
  detailStep: string;
  days: number[];
  dayLabel: string;
  rangeLabel: string;
  compact: boolean;
  tzSuffix: string;
}): string | null {
  if (!input.compact) {
    return `${input.dayLabel}, ${input.detailStep} ${input.rangeLabel}${input.tzSuffix}`;
  }
  const shortDay = compactWindowDayPrefix(input.days);
  if (shortDay === null) return null;
  const windowPart = shortDay ? `${shortDay} ${input.rangeLabel}` : input.rangeLabel;
  return `${input.compactStep}, ${windowPart}${input.tzSuffix}`;
}

function describeHourRangeWindow(
  { minute, hour, dayOfMonth, month, dayOfWeek }: CronFields,
  { compact, deltaMinutes, tzSuffix }: CronDescribeContext,
): string | null {
  if (dayOfMonth !== "*" || month !== "*") return null;
  const range = parseHourRange(hour);
  if (!range) return null;
  const minuteStep = parseStep(minute);
  const isFixedMinute = isLiteral(minute);
  if (!isFixedMinute && !minuteStep) return null;
  if (minuteStep && range.step !== 1) return null;

  const baseMinute = isFixedMinute ? Number.parseInt(minute, 10) : 0;
  const shiftedStart = shiftWallTime(range.start, baseMinute, deltaMinutes);
  const shiftedEnd = shiftWallTime(range.end, baseMinute, deltaMinutes);
  if (shiftedStart.dayDelta !== shiftedEnd.dayDelta || shiftedStart.hour >= shiftedEnd.hour) {
    return null;
  }

  const days = shiftDaysOfWeek(parseDayOfWeekField(dayOfWeek), shiftedStart.dayDelta);
  if (!days) return null;
  const dayLabel = formatDayOfWeekSet(days, compact);
  if (!dayLabel) return null;

  const rangeLabel = formatHourRange(
    shiftedStart.hour,
    shiftedEnd.hour,
    isFixedMinute ? shiftedStart.minute : 0,
    compact,
  );

  if (minuteStep) {
    return formatSteppedWindow({
      compactStep: `Every ${minuteStep}m`,
      detailStep: `every ${minuteStep} minutes`,
      days,
      dayLabel,
      rangeLabel,
      compact,
      tzSuffix,
    });
  }
  if (range.step > 1) {
    return formatSteppedWindow({
      compactStep: `Every ${range.step}h`,
      detailStep: `every ${range.step} hours`,
      days,
      dayLabel,
      rangeLabel,
      compact,
      tzSuffix,
    });
  }
  return compact
    ? `${dayLabel} ${rangeLabel}${tzSuffix}`
    : `${dayLabel}, every hour ${rangeLabel}${tzSuffix}`;
}

function shiftWallTime(hour: number, minute: number, deltaMinutes: number): ShiftedTime {
  const total = hour * 60 + minute + deltaMinutes;
  const dayDelta = Math.floor(total / 1440);
  const wrapped = ((total % 1440) + 1440) % 1440;
  return {
    hour: Math.floor(wrapped / 60),
    minute: wrapped % 60,
    dayDelta,
  };
}

/** The cron shapes worth naming, tried in order. Anything else returns null. */
const CRON_SHAPES: ((fields: CronFields, ctx: CronDescribeContext) => string | null)[] = [
  // "Every min" / "Every minute" / "Every 5m" / "Every 5 minutes"
  ({ minute, hour, dayOfMonth, month, dayOfWeek }, { compact }) => {
    if (hour !== "*" || dayOfMonth !== "*" || month !== "*" || dayOfWeek !== "*") return null;
    if (minute === "*") return compact ? "Every min" : "Every minute";
    const step = parseStep(minute);
    if (!step) return null;
    return compact ? `Every ${step}m` : `Every ${step} minutes`;
  },
  // "Hourly" / "Every hour" / "Hourly at :15" / "Every 2h" / "Every 2 hours at :30"
  ({ minute, hour, dayOfMonth, month, dayOfWeek }, { compact, deltaMinutes }) => {
    if (!isLiteral(minute) || dayOfMonth !== "*" || month !== "*" || dayOfWeek !== "*") {
      return null;
    }
    const step = hour === "*" ? 1 : parseStep(hour);
    if (!step) return null;
    const rawMinute = Number.parseInt(minute, 10);
    const shiftedMinute = (((rawMinute + deltaMinutes) % 60) + 60) % 60;
    const every = formatHourlyStep(step, compact);
    return shiftedMinute === 0 ? every : `${every} at :${pad2(shiftedMinute)}`;
  },
  // Hour range windows: "Weekdays 9-5" / "Daily 9-5" / "Every 15m, M-F 9-5" / "Every 2h, M-F 9-5"
  describeHourRangeWindow,
  // Specific month + day: "Feb 25 at 9am" (oneTime) or "Yearly, Feb 25 at 9am" / "Yearly on Feb 25 at 9am"
  (
    { minute, hour, dayOfMonth, month, dayOfWeek },
    { compact, oneTime, deltaMinutes, refYear, tzSuffix },
  ) => {
    if (!isLiteral(minute) || !isLiteral(hour) || !isLiteral(dayOfMonth) || !isLiteral(month)) {
      return null;
    }
    if (dayOfWeek !== "*") return null;
    const rawMonth = Number.parseInt(month, 10);
    const rawDay = Number.parseInt(dayOfMonth, 10);
    const shifted = shiftWallTime(
      Number.parseInt(hour, 10),
      Number.parseInt(minute, 10),
      deltaMinutes,
    );
    let displayMonth = rawMonth;
    let displayDay = rawDay;
    if (shifted.dayDelta !== 0) {
      const probe = new Date(Date.UTC(refYear, rawMonth - 1, rawDay + shifted.dayDelta));
      displayMonth = probe.getUTCMonth() + 1;
      displayDay = probe.getUTCDate();
    }
    const monthName = SHORT_MONTH_NAMES[displayMonth - 1];
    if (!monthName) return null;
    const time = formatShortTime(shifted.hour, shifted.minute);
    const dateAndTime = `${monthName} ${displayDay} at ${time}${tzSuffix}`;
    if (oneTime) {
      return dateAndTime;
    }
    return compact ? `Yearly, ${dateAndTime}` : `Yearly on ${dateAndTime}`;
  },
  // Every N days: "Every 3d at 9am" / "Every 3 days at 9am"
  ({ minute, hour, dayOfMonth, month, dayOfWeek }, { compact, deltaMinutes, tzSuffix }) => {
    if (!isLiteral(minute) || !isLiteral(hour) || month !== "*" || dayOfWeek !== "*") return null;
    const step = parseStep(dayOfMonth);
    if (!step) return null;
    const shifted = shiftWallTime(
      Number.parseInt(hour, 10),
      Number.parseInt(minute, 10),
      deltaMinutes,
    );
    const time = formatShortTime(shifted.hour, shifted.minute);
    return compact
      ? `Every ${step}d at ${time}${tzSuffix}`
      : `Every ${step} days at ${time}${tzSuffix}`;
  },
  // Monthly: "Monthly 15th at 10am" / "Monthly on the 15th at 10am"
  ({ minute, hour, dayOfMonth, month, dayOfWeek }, { compact, deltaMinutes, tzSuffix }) => {
    if (!isLiteral(minute) || !isLiteral(hour) || !isLiteral(dayOfMonth)) return null;
    if (month !== "*" || dayOfWeek !== "*") return null;
    const shifted = shiftWallTime(
      Number.parseInt(hour, 10),
      Number.parseInt(minute, 10),
      deltaMinutes,
    );
    const rawDay = Number.parseInt(dayOfMonth, 10);
    const shiftedDay = rawDay + shifted.dayDelta;
    // Only shift monthly day numbers when the shifted day is guaranteed to exist in every month.
    if (shifted.dayDelta !== 0 && (shiftedDay < 1 || shiftedDay > 28)) return null;
    const day = ordinal(shiftedDay);
    const time = formatShortTime(shifted.hour, shifted.minute);
    return compact
      ? `Monthly ${day} at ${time}${tzSuffix}`
      : `Monthly on the ${day} at ${time}${tzSuffix}`;
  },
  // Daily / Weekdays / Weekends / Mondays / MWF / Mon-Thu at one or multiple fixed times
  ({ minute, hour, dayOfMonth, month, dayOfWeek }, { compact, deltaMinutes, tzSuffix }) => {
    if (!isLiteral(minute) || dayOfMonth !== "*" || month !== "*") return null;
    const rawHours = parseHourList(hour);
    if (!rawHours || rawHours.length === 0) return null;
    if (rawHours.length > (compact ? 2 : 3)) return null;

    const rawMinute = Number.parseInt(minute, 10);
    const shiftedTimes = rawHours.map((h) => shiftWallTime(h, rawMinute, deltaMinutes));
    const baseDays = parseDayOfWeekField(dayOfWeek);
    if (!baseDays) return null;

    const isDaily = baseDays.length === 7;
    const dayDelta = shiftedTimes[0].dayDelta;
    if (!isDaily && shiftedTimes.some((item) => item.dayDelta !== dayDelta)) {
      return null;
    }

    const days = isDaily ? baseDays : shiftDaysOfWeek(baseDays, dayDelta);
    if (!days) return null;
    const dayLabel = formatDayOfWeekSet(days, compact);
    if (!dayLabel) return null;

    const sortedTimes = [...shiftedTimes].sort(
      (left, right) => left.hour * 60 + left.minute - (right.hour * 60 + right.minute),
    );
    const formattedTimes = sortedTimes.map((item) => formatShortTime(item.hour, item.minute));
    if (formattedTimes.length === 1) {
      return `${dayLabel} at ${formattedTimes[0]}${tzSuffix}`;
    }
    const joined = formattedTimes.join(", ");
    return compact ? `${dayLabel} ${joined}${tzSuffix}` : `${dayLabel} at ${joined}${tzSuffix}`;
  },
];

const shortTimeZoneNames = new Map<string, string>();
const zonedPartsFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * A time zone as people say it: "PT", "ET" for zones with a common abbreviation, else the offset
 * ("GMT+1"), since names like "Spain Time" are too long for a row.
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

export function isPacificTimeZone(timeZone: string = getDeviceTimeZone()): boolean {
  return shortTimeZoneName(timeZone) === "PT";
}

export function scheduleTimeZoneSuffix(deviceTimeZone?: string): string {
  return isPacificTimeZone(deviceTimeZone ?? getDeviceTimeZone()) ? "" : " PT";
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

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

export function getZonedDateParts(date: Date, timeZone: string): ZonedDateParts | null {
  try {
    let formatter = zonedPartsFormatters.get(timeZone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
      zonedPartsFormatters.set(timeZone, formatter);
    }
    const values: Record<string, string> = {};
    for (const part of formatter.formatToParts(date)) {
      if (part.type !== "literal") {
        values[part.type] = part.value;
      }
    }
    const year = Number.parseInt(values.year, 10);
    const month = Number.parseInt(values.month, 10);
    const day = Number.parseInt(values.day, 10);
    const hour = Number.parseInt(values.hour, 10) % 24;
    const minute = Number.parseInt(values.minute, 10);
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    return { year, month, day, hour, minute, weekday };
  } catch {
    return null;
  }
}

function resolveReferenceDate(
  referenceDate: string | Date | null | undefined,
  fields: CronFields,
): Date {
  if (referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())) {
    return referenceDate;
  }
  if (typeof referenceDate === "string") {
    const parsed = new Date(referenceDate);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  const now = new Date();
  if (isLiteral(fields.month) && isLiteral(fields.dayOfMonth)) {
    const m = Number.parseInt(fields.month, 10);
    const d = Number.parseInt(fields.dayOfMonth, 10);
    return new Date(Date.UTC(now.getUTCFullYear(), m - 1, d, 12, 0));
  }
  return now;
}

function computeTimeZoneDeltaMinutes(
  fromTimeZone: string,
  toTimeZone: string,
  at: Date,
): number | null {
  if (fromTimeZone === toTimeZone) return 0;
  const from = getZonedDateParts(at, fromTimeZone);
  const to = getZonedDateParts(at, toTimeZone);
  if (!from || !to) return null;
  const fromUtc = Date.UTC(from.year, from.month - 1, from.day, from.hour, from.minute);
  const toUtc = Date.UTC(to.year, to.month - 1, to.day, to.hour, to.minute);
  return Math.round((toUtc - fromUtc) / MS_PER_MINUTE);
}

function isLiteral(field: string): boolean {
  return /^\d+$/.test(field);
}

/** Compact 12-hour time: "9am", "9:30pm", "12am", "12pm". */
export function formatShortTime(hour: number, minute: number): string {
  const period = hour >= 12 ? "pm" : "am";
  const hour12 = hour % 12 || 12;
  return minute === 0 ? `${hour12}${period}` : `${hour12}:${pad2(minute)}${period}`;
}

function formatHourRange(
  startHour: number,
  endHour: number,
  minute: number,
  compact: boolean,
): string {
  if (compact && minute === 0) {
    if (startHour === 9 && endHour === 17) {
      return "9-5";
    }
    const startPeriod = startHour >= 12 ? "pm" : "am";
    const endPeriod = endHour >= 12 ? "pm" : "am";
    if (startPeriod === endPeriod) {
      return `${startHour % 12 || 12}-${endHour % 12 || 12}${endPeriod}`;
    }
  }
  return `${formatShortTime(startHour, minute)}-${formatShortTime(endHour, minute)}`;
}

function parseHourRange(field: string): { start: number; end: number; step: number } | null {
  const match = /^(\d+)-(\d+)(?:\/(\d+))?$/.exec(field);
  if (!match) return null;
  const start = Number.parseInt(match[1], 10);
  const end = Number.parseInt(match[2], 10);
  const step = match[3] ? Number.parseInt(match[3], 10) : 1;
  if (start >= end || step < 1) return null;
  return { start, end, step };
}

interface MultiTimeCronSpec {
  slots: Array<{ hour: number; minute: number }>;
  allowedDaySet: Set<number>;
  sourceTimeZone: string;
}

function parseMultiTimeCronSpec(cadence: CronCadence): MultiTimeCronSpec | null {
  const trimmed = cadence.expression.trim();
  if (validateCron(trimmed) !== null) return null;
  const [minute, hour, dayOfMonth, month, dayOfWeek] = trimmed.split(/\s+/);
  if (dayOfMonth !== "*" || month !== "*") return null;
  const minutes = parseLiteralList(minute);
  const hours = parseLiteralList(hour);
  if (!minutes || !hours) return null;
  const totalSlots = minutes.length * hours.length;
  if (totalSlots <= 1 || totalSlots > 24) return null;

  const allowedDays = parseDayOfWeekField(dayOfWeek);
  if (!allowedDays || allowedDays.length === 0) return null;

  const slots: Array<{ hour: number; minute: number }> = [];
  for (const h of hours) {
    for (const m of minutes) {
      slots.push({ hour: h, minute: m });
    }
  }
  return {
    slots,
    allowedDaySet: new Set(allowedDays),
    sourceTimeZone: cadence.timezone ?? "UTC",
  };
}

/**
 * For a cron with an explicit list of fixed clock times (e.g. `0 9,16,20 * * *` or
 * `0,30 9,17 * * 1-5`), returns the remaining run instants in its current cycle starting after
 * `nextRunAt` (up to `maxTotal` total runs including `nextRunAt`, stopping at `expiresAt`).
 * Returns an empty array for single-time, wildcard, stepped, or date-scoped crons.
 */
export function expandMultiTimeCronCycle(
  cadence: CronCadence,
  nextRunAt: Date,
  options?: { maxTotal?: number | null; expiresAt?: string | null },
): Date[] {
  const spec = parseMultiTimeCronSpec(cadence);
  if (!spec) return [];

  const totalSlots = spec.slots.length;
  const targetTotal =
    options?.maxTotal && options.maxTotal > 0 ? Math.min(totalSlots, options.maxTotal) : totalSlots;
  if (targetTotal <= 1) return [];

  const nextParts = getZonedDateParts(nextRunAt, spec.sourceTimeZone);
  if (!nextParts) return [];

  const expiresMs = options?.expiresAt ? Date.parse(options.expiresAt) : Number.NaN;
  const nextRunMs = nextRunAt.getTime();
  const nextMinutesOfDay = nextParts.hour * 60 + nextParts.minute;
  const needed = targetTotal - 1;
  const results: Date[] = [];

  for (let dayOffset = 0; dayOffset <= 7 && results.length < needed; dayOffset += 1) {
    const dayProbe = new Date(
      Date.UTC(nextParts.year, nextParts.month - 1, nextParts.day + dayOffset),
    );
    if (!spec.allowedDaySet.has(dayProbe.getUTCDay())) continue;
    const year = dayProbe.getUTCFullYear();
    const monthNum = dayProbe.getUTCMonth() + 1;
    const day = dayProbe.getUTCDate();
    for (const slot of spec.slots) {
      if (dayOffset === 0 && slot.hour * 60 + slot.minute <= nextMinutesOfDay) continue;
      const candidate = zonedWallTimeToDate(
        year,
        monthNum,
        day,
        slot.hour,
        slot.minute,
        spec.sourceTimeZone,
      );
      if (!candidate || candidate.getTime() <= nextRunMs) continue;
      if (Number.isFinite(expiresMs) && candidate.getTime() > expiresMs) return results;
      results.push(candidate);
      if (results.length >= needed) break;
    }
  }
  return results;
}

function zonedWallTimeToDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date | null {
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute);
  let estimate = new Date(targetUtc);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const parts = getZonedDateParts(estimate, timeZone);
    if (!parts) return null;
    const actualUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
    const diffMs = targetUtc - actualUtc;
    if (diffMs === 0) break;
    estimate = new Date(estimate.getTime() + diffMs);
  }
  const verified = getZonedDateParts(estimate, timeZone);
  if (
    !verified ||
    verified.year !== year ||
    verified.month !== month ||
    verified.day !== day ||
    verified.hour !== hour ||
    verified.minute !== minute
  ) {
    return null;
  }
  return estimate;
}

function parseLiteralList(field: string): number[] | null {
  const parts = field.split(",");
  const values = new Set<number>();
  for (const part of parts) {
    if (!isLiteral(part)) return null;
    values.add(Number.parseInt(part, 10));
  }
  return [...values].sort((a, b) => a - b);
}

function parseHourList(field: string): number[] | null {
  return parseLiteralList(field);
}

function parseDayOfWeekField(field: string): number[] | null {
  if (field === "*") return [0, 1, 2, 3, 4, 5, 6];
  const days = new Set<number>();
  for (const part of field.split(",")) {
    const rangeMatch = /^(\d)-(\d)$/.exec(part);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1], 10);
      const end = Number.parseInt(rangeMatch[2], 10);
      if (start > end) return null;
      for (let d = start; d <= end; d += 1) {
        days.add(d);
      }
      continue;
    }
    if (/^\d$/.test(part)) {
      days.add(Number.parseInt(part, 10));
      continue;
    }
    return null;
  }
  return [...days].sort((a, b) => a - b);
}

function shiftDaysOfWeek(days: number[] | null, dayDelta: number): number[] | null {
  if (!days) return null;
  if (dayDelta === 0) return days;
  return [...new Set(days.map((d) => (((d + dayDelta) % 7) + 7) % 7))].sort((a, b) => a - b);
}

function isContiguous(days: number[]): boolean {
  for (let i = 1; i < days.length; i += 1) {
    if (days[i] !== days[i - 1] + 1) return false;
  }
  return true;
}

function formatDayOfWeekSet(days: number[], compact: boolean): string | null {
  if (days.length === 0) return null;
  if (days.length === 7) return "Daily";
  const key = days.join(",");
  if (key === "1,2,3,4,5") return "Weekdays";
  if (key === "0,6") return "Weekends";
  if (days.length === 1) {
    const day = DAY_NAMES[days[0]];
    return day ? `${day}s` : null;
  }
  if (compact && COMPACT_WEEKDAY_CODES[key]) {
    return COMPACT_WEEKDAY_CODES[key];
  }
  if (days.length >= 3 && isContiguous(days)) {
    return `${SHORT_DAY_NAMES[days[0]]}-${SHORT_DAY_NAMES[days[days.length - 1]]}`;
  }
  if (days.length <= 3) {
    return days.map((d) => SHORT_DAY_NAMES[d]).join(", ");
  }
  return null;
}

function compactWindowDayPrefix(days: number[]): string | null {
  if (days.length === 7) return "";
  const key = days.join(",");
  if (key === "1,2,3,4,5") return "M-F";
  if (key === "0,6") return "Sat-Sun";
  if (COMPACT_WEEKDAY_CODES[key]) return COMPACT_WEEKDAY_CODES[key];
  if (days.length === 1) return `${DAY_NAMES[days[0]]}s`;
  if (days.length >= 3 && isContiguous(days)) {
    return `${SHORT_DAY_NAMES[days[0]]}-${SHORT_DAY_NAMES[days[days.length - 1]]}`;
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

/** Full scheduled date/time in PT, appending " PT" when the device is not in PT. */
export function formatScheduleFullDate(iso: string | null, deviceTimeZone?: string): string {
  if (!iso) return "not planned";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "not planned";
  const parts = getZonedDateParts(date, SCHEDULE_DISPLAY_TIMEZONE);
  if (!parts) return "not planned";
  const weekday = SHORT_DAY_NAMES[parts.weekday];
  const month = SHORT_MONTH_NAMES[parts.month - 1];
  const time = formatShortTime(parts.hour, parts.minute);
  return `${weekday}, ${month} ${parts.day}, ${time}${scheduleTimeZoneSuffix(deviceTimeZone)}`;
}

export function formatScheduleLimits(
  schedule: Pick<ScheduleSummary, "maxRuns" | "expiresAt">,
  deviceTimeZone?: string,
): string | null {
  const parts: string[] = [];
  if (schedule.maxRuns !== null) {
    parts.push(schedule.maxRuns === 1 ? "Runs once" : `Up to ${schedule.maxRuns} runs`);
  }
  if (schedule.expiresAt) {
    parts.push(`Ends ${formatScheduleFullDate(schedule.expiresAt, deviceTimeZone)}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function formatScheduleRunSummary(summary: string | null | undefined): string | null {
  if (!summary) return null;
  const plain = stripMarkdownToText(summary).replace(/\s+/g, " ").trim();
  return plain.length > 0 ? plain : null;
}

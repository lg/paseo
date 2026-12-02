import type { ScheduleSummary } from "@getpaseo/protocol/schedule/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  describeCron,
  everyMsToParts,
  formatCadence,
  formatScheduleFullDate,
  formatScheduleLimits,
  formatScheduleRunSummary,
  formatShortTime,
  shortTimeZoneName,
  formatNextRun,
  isNewAgentSchedule,
  isPacificTimeZone,
  scheduleProductName,
  partsToEveryMs,
  resolveScheduleTitle,
  validateCron,
} from "./schedule-format";

const PT = "America/Los_Angeles";
const ET = "America/New_York";
const WINTER_REF = "2026-12-02T17:00:00.000Z";
const SUMMER_REF = "2026-07-02T17:00:00.000Z";

function createSchedule(input: {
  name?: string | null;
  prompt?: string;
  title?: string | null;
  targetType?: "agent" | "new-agent";
}): ScheduleSummary {
  return {
    id: "schedule-1",
    name: input.name ?? null,
    prompt: input.prompt ?? "Run the task",
    cadence: { type: "every", everyMs: 60_000 },
    target:
      input.targetType === "agent"
        ? { type: "agent", agentId: "00000000-0000-4000-8000-000000000000" }
        : {
            type: "new-agent",
            config: {
              provider: "codex",
              cwd: "/tmp/project",
              title: input.title,
            },
          },
    status: "active",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    pausedAt: null,
    expiresAt: null,
    maxRuns: null,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("schedule title helpers", () => {
  it("identifies new-agent schedules", () => {
    expect(isNewAgentSchedule(createSchedule({ targetType: "new-agent" }))).toBe(true);
    expect(isNewAgentSchedule(createSchedule({ targetType: "agent" }))).toBe(false);
  });

  it("labels engine records by product meaning", () => {
    expect(scheduleProductName(createSchedule({ targetType: "new-agent" }))).toBe("Schedule");
    expect(scheduleProductName(createSchedule({ targetType: "agent" }))).toBe("Heartbeat");
  });

  it("resolves display titles by name, config title, prompt, then fallback", () => {
    expect(
      resolveScheduleTitle(createSchedule({ name: "Morning run", title: "Config title" })),
    ).toBe("Morning run");
    expect(resolveScheduleTitle(createSchedule({ name: " ", title: "Config title" }))).toBe(
      "Config title",
    );
    expect(
      resolveScheduleTitle(createSchedule({ name: " ", title: " ", prompt: "\nPrompt line" })),
    ).toBe("Prompt line");
    expect(resolveScheduleTitle(createSchedule({ name: " ", title: " ", prompt: "\n  " }))).toBe(
      "Untitled schedule",
    );
  });
});

describe("interval formatting", () => {
  it("round-trips interval parts and formats detailed and compact cadence labels", () => {
    expect(everyMsToParts(2 * 24 * 60 * 60_000)).toEqual({ value: 2, unit: "days" });
    expect(everyMsToParts(3 * 60 * 60_000)).toEqual({ value: 3, unit: "hours" });
    expect(everyMsToParts(90_000)).toEqual({ value: 2, unit: "minutes" });
    expect(everyMsToParts(0)).toEqual({ value: 1, unit: "hours" });

    expect(partsToEveryMs(2, "hours")).toBe(2 * 60 * 60_000);
    expect(partsToEveryMs(0, "minutes")).toBe(60_000);
    expect(formatCadence({ type: "every", everyMs: 2 * 60 * 60_000 })).toBe("Every 2 hours");
    expect(formatCadence({ type: "every", everyMs: 2 * 60 * 60_000 }, { compact: true })).toBe(
      "Every 2h",
    );
    expect(formatCadence({ type: "every", everyMs: 60_000 }, { compact: true })).toBe("Every min");
    expect(formatCadence({ type: "every", everyMs: 60 * 60_000 }, { compact: true })).toBe(
      "Hourly",
    );
    expect(formatCadence({ type: "every", everyMs: 24 * 60 * 60_000 }, { compact: true })).toBe(
      "Daily",
    );
  });
});

describe("formatShortTime", () => {
  it("formats compact 12-hour times without :00 on the hour", () => {
    expect(formatShortTime(0, 0)).toBe("12am");
    expect(formatShortTime(0, 5)).toBe("12:05am");
    expect(formatShortTime(9, 0)).toBe("9am");
    expect(formatShortTime(12, 0)).toBe("12pm");
    expect(formatShortTime(21, 0)).toBe("9pm");
    expect(formatShortTime(21, 30)).toBe("9:30pm");
  });
});

describe("describeCron", () => {
  it("humanizes common cron shapes in detailed and compact modes on a PT device", () => {
    const detailed = { deviceTimeZone: PT, referenceDate: WINTER_REF };
    const compact = { compact: true, deviceTimeZone: PT, referenceDate: WINTER_REF };

    expect(describeCron({ type: "cron", expression: "* * * * *", timezone: PT }, detailed)).toBe(
      "Every minute",
    );
    expect(describeCron({ type: "cron", expression: "* * * * *", timezone: PT }, compact)).toBe(
      "Every min",
    );
    expect(describeCron({ type: "cron", expression: "*/5 * * * *", timezone: PT }, detailed)).toBe(
      "Every 5 minutes",
    );
    expect(describeCron({ type: "cron", expression: "*/5 * * * *", timezone: PT }, compact)).toBe(
      "Every 5m",
    );
    expect(describeCron({ type: "cron", expression: "0 * * * *", timezone: PT }, detailed)).toBe(
      "Every hour",
    );
    expect(describeCron({ type: "cron", expression: "0 * * * *", timezone: PT }, compact)).toBe(
      "Hourly",
    );
    expect(describeCron({ type: "cron", expression: "15 * * * *", timezone: PT }, detailed)).toBe(
      "Every hour at :15",
    );
    expect(describeCron({ type: "cron", expression: "15 * * * *", timezone: PT }, compact)).toBe(
      "Hourly at :15",
    );
    expect(describeCron({ type: "cron", expression: "0 */2 * * *", timezone: PT }, detailed)).toBe(
      "Every 2 hours",
    );
    expect(describeCron({ type: "cron", expression: "0 */2 * * *", timezone: PT }, compact)).toBe(
      "Every 2h",
    );
    expect(describeCron({ type: "cron", expression: "30 */6 * * *", timezone: PT }, detailed)).toBe(
      "Every 6 hours at :30",
    );
    expect(describeCron({ type: "cron", expression: "30 */6 * * *", timezone: PT }, compact)).toBe(
      "Every 6h at :30",
    );

    expect(describeCron({ type: "cron", expression: "0 9 * * *", timezone: PT }, detailed)).toBe(
      "Daily at 9am",
    );
    expect(describeCron({ type: "cron", expression: "30 21 * * *", timezone: PT }, compact)).toBe(
      "Daily at 9:30pm",
    );
    expect(describeCron({ type: "cron", expression: "0 9 * * 1-5", timezone: PT }, detailed)).toBe(
      "Weekdays at 9am",
    );
    expect(describeCron({ type: "cron", expression: "0 9 * * 0,6", timezone: PT }, detailed)).toBe(
      "Weekends at 9am",
    );
    expect(describeCron({ type: "cron", expression: "0 9 * * 1", timezone: PT }, compact)).toBe(
      "Mondays at 9am",
    );
    expect(describeCron({ type: "cron", expression: "0 9 * * 1,3,5", timezone: PT }, compact)).toBe(
      "MWF at 9am",
    );
    expect(
      describeCron({ type: "cron", expression: "0 9 * * 1,3,5", timezone: PT }, detailed),
    ).toBe("Mon, Wed, Fri at 9am");
    expect(describeCron({ type: "cron", expression: "0 9 * * 2,4", timezone: PT }, compact)).toBe(
      "TuTh at 9am",
    );
    expect(describeCron({ type: "cron", expression: "0 9 * * 1-4", timezone: PT }, compact)).toBe(
      "Mon-Thu at 9am",
    );
    expect(describeCron({ type: "cron", expression: "0 9,17 * * *", timezone: PT }, compact)).toBe(
      "Daily 9am, 5pm",
    );
    expect(describeCron({ type: "cron", expression: "0 9,17 * * *", timezone: PT }, detailed)).toBe(
      "Daily at 9am, 5pm",
    );

    expect(
      describeCron({ type: "cron", expression: "0 9-17 * * 1-5", timezone: PT }, compact),
    ).toBe("Weekdays 9-5");
    expect(
      describeCron({ type: "cron", expression: "0 9-17 * * 1-5", timezone: PT }, detailed),
    ).toBe("Weekdays, every hour 9am-5pm");
    expect(
      describeCron({ type: "cron", expression: "*/15 9-17 * * 1-5", timezone: PT }, compact),
    ).toBe("Every 15m, M-F 9-5");
    expect(
      describeCron({ type: "cron", expression: "*/15 9-17 * * 1-5", timezone: PT }, detailed),
    ).toBe("Weekdays, every 15 minutes 9am-5pm");
    expect(describeCron({ type: "cron", expression: "0 14-18 * * *", timezone: PT }, compact)).toBe(
      "Daily 2-6pm",
    );

    expect(describeCron({ type: "cron", expression: "0 9 */3 * *", timezone: PT }, compact)).toBe(
      "Every 3d at 9am",
    );
    expect(describeCron({ type: "cron", expression: "0 9 */3 * *", timezone: PT }, detailed)).toBe(
      "Every 3 days at 9am",
    );

    expect(describeCron({ type: "cron", expression: "0 10 15 * *", timezone: PT }, compact)).toBe(
      "Monthly 15th at 10am",
    );
    expect(describeCron({ type: "cron", expression: "0 10 15 * *", timezone: PT }, detailed)).toBe(
      "Monthly on the 15th at 10am",
    );
    expect(describeCron({ type: "cron", expression: "0 10 1 * *", timezone: PT }, detailed)).toBe(
      "Monthly on the 1st at 10am",
    );
    expect(describeCron({ type: "cron", expression: "0 10 12 * *", timezone: PT }, detailed)).toBe(
      "Monthly on the 12th at 10am",
    );
  });

  it("distinguishes one-time date crons from recurring yearly date crons", () => {
    expect(
      describeCron(
        { type: "cron", expression: "0 21 25 2 *", timezone: PT },
        { compact: true, oneTime: true, deviceTimeZone: PT },
      ),
    ).toBe("Feb 25 at 9pm");
    expect(
      describeCron(
        { type: "cron", expression: "0 9 25 2 *", timezone: PT },
        { compact: false, oneTime: true, deviceTimeZone: PT },
      ),
    ).toBe("Feb 25 at 9am");
    expect(
      describeCron(
        { type: "cron", expression: "0 9 25 2 *", timezone: PT },
        { compact: true, oneTime: false, deviceTimeZone: PT },
      ),
    ).toBe("Yearly, Feb 25 at 9am");
    expect(
      describeCron(
        { type: "cron", expression: "0 9 25 2 *", timezone: PT },
        { compact: false, oneTime: false, deviceTimeZone: PT },
      ),
    ).toBe("Yearly on Feb 25 at 9am");
  });

  it("always converts schedule times to PT, never shows UTC, and appends PT off Pacific devices", () => {
    // 17:00 UTC in winter (PST, UTC-8) is 9am PT; in summer (PDT, UTC-7) is 10am PT.
    expect(
      describeCron(
        { type: "cron", expression: "0 17 * * *" },
        { deviceTimeZone: PT, referenceDate: WINTER_REF },
      ),
    ).toBe("Daily at 9am");
    expect(
      describeCron(
        { type: "cron", expression: "0 17 * * *" },
        { deviceTimeZone: PT, referenceDate: SUMMER_REF },
      ),
    ).toBe("Daily at 10am");

    // Non-PT device appends " PT".
    expect(
      describeCron(
        { type: "cron", expression: "0 17 * * *" },
        { deviceTimeZone: ET, referenceDate: WINTER_REF },
      ),
    ).toBe("Daily at 9am PT");
    expect(
      describeCron(
        { type: "cron", expression: "0 9 * * *", timezone: PT },
        { compact: true, deviceTimeZone: "UTC", referenceDate: WINTER_REF },
      ),
    ).toBe("Daily at 9am PT");
    expect(
      describeCron(
        { type: "cron", expression: "0 9 * * *", timezone: ET },
        { deviceTimeZone: ET, referenceDate: WINTER_REF },
      ),
    ).toBe("Daily at 6am PT");

    // Day wraparound when converting UTC -> PT (02:00 UTC Mon-Fri = 6pm PT Sun-Thu).
    expect(
      describeCron(
        { type: "cron", expression: "0 2 * * 1-5" },
        { compact: true, deviceTimeZone: PT, referenceDate: WINTER_REF },
      ),
    ).toBe("Sun-Thu at 6pm");
    expect(
      describeCron(
        { type: "cron", expression: "0 2 1 3 *" },
        { compact: true, oneTime: true, deviceTimeZone: PT, referenceDate: WINTER_REF },
      ),
    ).toBe("Feb 28 at 6pm");
  });

  it("falls back to Custom in compact mode and raw expression in detailed mode for unrecognized or invalid crons", () => {
    expect(describeCron({ type: "cron", expression: "not a cron", timezone: PT })).toBeNull();
    expect(describeCron({ type: "cron", expression: "0 9 13 * 5", timezone: PT })).toBeNull();
    expect(describeCron({ type: "cron", expression: "*/5 9 * * *", timezone: PT })).toBeNull();

    expect(
      formatCadence({ type: "cron", expression: "0 9 13 * 5", timezone: PT }, { compact: true }),
    ).toBe("Custom");
    expect(
      formatCadence({ type: "cron", expression: "0 9 13 * 5", timezone: PT }, { compact: false }),
    ).toBe("0 9 13 * 5");
    expect(
      formatCadence({ type: "cron", expression: "not a cron", timezone: PT }, { compact: true }),
    ).toBe("Custom");
  });
});

describe("validateCron", () => {
  it("accepts structurally valid cron expressions", () => {
    expect(validateCron("*/5 9-17 * 1,6 1-5")).toBeNull();
  });

  it("rejects step fields with extra slash tokens", () => {
    expect(validateCron("*/5/2 * * * *")).toBe("Invalid minute step");
  });

  it("rejects malformed fields with targeted messages", () => {
    expect(validateCron("")).toBe("Enter a cron expression");
    expect(validateCron("* * *")).toBe("Cron expressions must have 5 fields");
    expect(validateCron("60 * * * *")).toBe("Invalid minute value");
    expect(validateCron("* 24 * * *")).toBe("Invalid hour value");
    expect(validateCron("* * 31-1 * *")).toBe("Invalid day-of-month range");
    expect(validateCron("* * * */0 *")).toBe("Invalid month step");
    expect(validateCron("* * * * mon")).toBe("Invalid day-of-week value");
  });
});

describe("formatNextRun", () => {
  it("formats next-run distance from the current clock", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));

    expect(formatNextRun(null)).toBe("");
    expect(formatNextRun("not-a-date")).toBe("");
    expect(formatNextRun("2026-01-01T00:00:15.000Z")).toBe("soon");
    expect(formatNextRun("2026-01-01T00:30:00.000Z")).toBe("in 30m");
    expect(formatNextRun("2026-01-01T03:00:00.000Z")).toBe("in 3h");
    expect(formatNextRun("2026-01-03T00:00:00.000Z")).toBe("in 2d");
  });
});

describe("shortTimeZoneName and isPacificTimeZone", () => {
  it("uses the common abbreviation, else the offset, and detects Pacific time zones", () => {
    expect(shortTimeZoneName("America/Los_Angeles")).toBe("PT");
    expect(shortTimeZoneName("America/Chicago")).toBe("CT");
    expect(shortTimeZoneName("Asia/Kolkata")).toBe("GMT+5:30");
    expect(shortTimeZoneName("UTC")).toBe("UTC");
    expect(shortTimeZoneName("Not/AZone")).toBe("Not/AZone");

    expect(isPacificTimeZone("America/Los_Angeles")).toBe(true);
    expect(isPacificTimeZone("America/Vancouver")).toBe(true);
    expect(isPacificTimeZone("America/New_York")).toBe(false);
    expect(isPacificTimeZone("UTC")).toBe(false);
  });
});

describe("formatScheduleLimits and formatScheduleFullDate", () => {
  it("formats full dates in PT and appends PT only on non-PT devices", () => {
    expect(formatScheduleFullDate(null)).toBe("not planned");
    expect(formatScheduleFullDate("bad")).toBe("not planned");
    expect(formatScheduleFullDate("2027-02-25T17:00:00.000Z", PT)).toBe("Thu, Feb 25, 9am");
    expect(formatScheduleFullDate("2027-02-25T17:30:00.000Z", ET)).toBe("Thu, Feb 25, 9:30am PT");

    expect(formatScheduleLimits({ maxRuns: null, expiresAt: null })).toBeNull();
    expect(formatScheduleLimits({ maxRuns: 1, expiresAt: null })).toBe("Runs once");
    expect(formatScheduleLimits({ maxRuns: 5, expiresAt: null })).toBe("Up to 5 runs");
    expect(formatScheduleLimits({ maxRuns: 3, expiresAt: "2026-12-01T19:00:00.000Z" }, PT)).toBe(
      "Up to 3 runs · Ends Tue, Dec 1, 11am",
    );
    expect(formatScheduleLimits({ maxRuns: 3, expiresAt: "2026-12-01T19:00:00.000Z" }, ET)).toBe(
      "Up to 3 runs · Ends Tue, Dec 1, 11am PT",
    );
  });
});

describe("formatScheduleRunSummary", () => {
  it("strips markdown links, urls, and inline formatting", () => {
    expect(formatScheduleRunSummary(null)).toBeNull();
    expect(formatScheduleRunSummary("   ")).toBeNull();
    expect(
      formatScheduleRunSummary(
        "No change on [SEC-75676](https://envoycom.atlassian.net/browse/SEC-75676) (`In Review`).",
      ),
    ).toBe("No change on SEC-75676 (In Review).");
    expect(
      formatScheduleRunSummary("No change on [SEC-75676](https://envoycom.atlassian.net/bro…"),
    ).toBe("No change on SEC-75676");
  });
});

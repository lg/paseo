import type { ScheduleSummary } from "@getpaseo/protocol/schedule/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  describeCron,
  everyMsToParts,
  formatCadence,
  formatScheduleFullDate,
  formatScheduleLimits,
  formatScheduleRunSummary,
  shortTimeZoneName,
  formatNextRun,
  isNewAgentSchedule,
  scheduleProductName,
  partsToEveryMs,
  resolveScheduleTitle,
  validateCron,
} from "./schedule-format";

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
  it("round-trips interval parts and formats cadence labels", () => {
    expect(everyMsToParts(2 * 24 * 60 * 60_000)).toEqual({ value: 2, unit: "days" });
    expect(everyMsToParts(3 * 60 * 60_000)).toEqual({ value: 3, unit: "hours" });
    expect(everyMsToParts(90_000)).toEqual({ value: 2, unit: "minutes" });
    expect(everyMsToParts(0)).toEqual({ value: 1, unit: "hours" });

    expect(partsToEveryMs(2, "hours")).toBe(2 * 60 * 60_000);
    expect(partsToEveryMs(0, "minutes")).toBe(60_000);
    expect(formatCadence({ type: "every", everyMs: 2 * 60 * 60_000 })).toBe("Every 2 hours");
  });
});

describe("describeCron", () => {
  it("humanizes common fixed-time cron shapes", () => {
    expect(describeCron({ type: "cron", expression: "* * * * *" })).toBe("Every minute");
    expect(describeCron({ type: "cron", expression: "0 * * * *" })).toBe("Every hour");
    expect(describeCron({ type: "cron", expression: "15 * * * *" })).toBe("Every hour at :15");
    expect(describeCron({ type: "cron", expression: "0 9 * * *" })).toBe("Daily at 09:00 UTC");
    expect(describeCron({ type: "cron", expression: "0 9 * * 1-5" })).toBe("Weekdays at 09:00 UTC");
    expect(describeCron({ type: "cron", expression: "0 9 * * 0,6" })).toBe("Weekends at 09:00 UTC");
    expect(describeCron({ type: "cron", expression: "0 9 * * 1" })).toBe("Mondays at 09:00 UTC");
    expect(describeCron({ type: "cron", expression: "*/5 * * * *" })).toBe("Every 5 minutes");
    expect(describeCron({ type: "cron", expression: "0 */2 * * *" })).toBe("Every 2 hours");
    expect(describeCron({ type: "cron", expression: "30 */6 * * *" })).toBe("Every 6 hours at :30");
    expect(describeCron({ type: "cron", expression: "0 10 15 * *" })).toBe(
      "Monthly on the 15th at 10:00 UTC",
    );
    expect(describeCron({ type: "cron", expression: "0 10 1 * *" })).toBe(
      "Monthly on the 1st at 10:00 UTC",
    );
    expect(describeCron({ type: "cron", expression: "0 10 12 * *" })).toBe(
      "Monthly on the 12th at 10:00 UTC",
    );
  });

  it("labels fixed-time cron cadences with their stored timezone, shortened", () => {
    expect(
      describeCron({
        type: "cron",
        expression: "0 9 * * *",
        timezone: "America/New_York",
      }),
    ).toBe("Daily at 09:00 ET");
    expect(
      formatCadence({
        type: "cron",
        expression: "0 9 * * 1-5",
        timezone: "Asia/Tokyo",
      }),
    ).toBe("Weekdays at 09:00 GMT+9");
  });

  it("keeps timezone-less fixed-time cron cadences labeled as UTC", () => {
    expect(formatCadence({ type: "cron", expression: "0 9 * * *" })).toBe("Daily at 09:00 UTC");
  });

  it("returns null for invalid or unrecognized valid cron expressions", () => {
    expect(describeCron({ type: "cron", expression: "not a cron" })).toBeNull();
    expect(describeCron({ type: "cron", expression: "*/5 9 * * *" })).toBeNull();
    expect(describeCron({ type: "cron", expression: "0 9 1 1 *" })).toBeNull();
    expect(formatCadence({ type: "cron", expression: "0 9 * * *" })).toBe("Daily at 09:00 UTC");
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

describe("shortTimeZoneName", () => {
  it("uses the common abbreviation, else the offset, and keeps UTC", () => {
    expect(shortTimeZoneName("America/Los_Angeles")).toBe("PT");
    expect(shortTimeZoneName("America/Chicago")).toBe("CT");
    expect(shortTimeZoneName("Asia/Kolkata")).toBe("GMT+5:30");
    expect(shortTimeZoneName("UTC")).toBe("UTC");
    expect(shortTimeZoneName("Not/AZone")).toBe("Not/AZone");
  });
});

describe("formatScheduleLimits", () => {
  it("formats maxRuns and expiresAt combinations", () => {
    expect(formatScheduleLimits({ maxRuns: null, expiresAt: null })).toBeNull();
    expect(formatScheduleLimits({ maxRuns: 1, expiresAt: null })).toBe("Runs once");
    expect(formatScheduleLimits({ maxRuns: 5, expiresAt: null })).toBe("Up to 5 runs");
    expect(formatScheduleFullDate(null)).toBe("not planned");
    expect(formatScheduleFullDate("bad")).toBe("not planned");
    const withExpiry = formatScheduleLimits({
      maxRuns: 3,
      expiresAt: "2026-12-01T19:00:00.000Z",
    });
    expect(withExpiry).toContain("Up to 3 runs · Ends ");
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

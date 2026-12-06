import { describe, expect, it } from "vitest";
import type { AggregatedSchedule } from "@/schedules/aggregated-schedules";
import {
  formatScheduledRunTime,
  formatScheduledRunTimes,
  listScheduledForSidebar,
  listScheduledItemsForSidebar,
} from "@/schedules/sidebar-scheduled";

const NOW = new Date(2026, 9, 31, 10, 0);

function scheduleId(entry: AggregatedSchedule): string {
  return entry.id;
}

function schedule(
  id: string,
  fields: Partial<
    Pick<AggregatedSchedule, "name" | "status" | "nextRunAt" | "expiresAt" | "cadence" | "maxRuns">
  >,
): AggregatedSchedule {
  return {
    id,
    name: id,
    prompt: "Check status",
    cadence: { type: "cron", expression: "0 9 * * *" },
    target: { type: "new-agent", config: { provider: "claude", cwd: "/repo" } },
    status: "active",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    pausedAt: null,
    expiresAt: null,
    maxRuns: null,
    serverId: "srv",
    serverName: "Host",
    ...fields,
  };
}

describe("listScheduledItemsForSidebar", () => {
  it("puts snoozed workspaces among active schedules by time, ahead of paused ones", () => {
    const items = listScheduledItemsForSidebar(
      [
        schedule("paused", { status: "paused" }),
        schedule("morning", { nextRunAt: new Date(2026, 10, 1, 9).toISOString() }),
        schedule("noon", { nextRunAt: new Date(2026, 9, 31, 12).toISOString() }),
      ],
      [
        { id: "evening", snoozedUntil: new Date(2026, 9, 31, 18).toISOString() },
        { id: "soon", snoozedUntil: new Date(2026, 9, 31, 11).toISOString() },
      ],
      NOW,
    );

    expect(
      items.map((item) => (item.kind === "schedule" ? item.schedule.id : item.workspace.id)),
    ).toEqual(["soon", "noon", "evening", "morning", "paused"]);
  });

  it("places indefinite PR snoozes after timed items and ahead of paused schedules", () => {
    const items = listScheduledItemsForSidebar(
      [
        schedule("paused", { status: "paused" }),
        schedule("noon", { nextRunAt: new Date(2026, 9, 31, 12).toISOString() }),
      ],
      [
        {
          id: "pr-wait",
          snoozedUntil: null,
          changeRequestSnooze: { wokeAt: null },
        },
        { id: "soon", snoozedUntil: new Date(2026, 9, 31, 11).toISOString() },
      ],
      NOW,
    );

    expect(
      items.map((item) => (item.kind === "schedule" ? item.schedule.id : item.workspace.id)),
    ).toEqual(["soon", "noon", "pr-wait", "paused"]);
  });

  it("hides workspace-owned heartbeats and sorts schedule-snoozed workspaces by their next check", () => {
    const heartbeat = schedule("hb-1", {
      nextRunAt: new Date(2026, 9, 31, 11, 30).toISOString(),
    });
    const standalone = schedule("daily", {
      nextRunAt: new Date(2026, 9, 31, 12, 0).toISOString(),
    });
    const items = listScheduledItemsForSidebar(
      [heartbeat, standalone],
      [
        {
          id: "ws-hb",
          workspaceKey: "srv-1:ws-hb",
          snoozedUntil: null,
          scheduleSnooze: { wokeAt: null },
        },
      ],
      NOW,
      {
        hiddenScheduleKeys: new Set([`${heartbeat.serverId}:${heartbeat.id}`]),
        heartbeatsByWorkspaceKey: new Map([["srv-1:ws-hb", [heartbeat]]]),
      },
    );

    expect(
      items.map((item) => (item.kind === "schedule" ? item.schedule.id : item.workspace.id)),
    ).toEqual(["ws-hb", "daily"]);
  });
});

describe("listScheduledForSidebar", () => {
  it("lists active schedules soonest first, then paused ones by title", () => {
    const list = listScheduledForSidebar(
      [
        schedule("later", { nextRunAt: new Date(2026, 10, 3, 9).toISOString() }),
        schedule("b-paused", {
          status: "paused",
          nextRunAt: new Date(2026, 9, 31, 11).toISOString(),
        }),
        schedule("today", { nextRunAt: new Date(2026, 9, 31, 11).toISOString() }),
        schedule("due", { nextRunAt: new Date(2026, 9, 31, 9).toISOString() }),
        schedule("a-paused", { status: "paused" }),
      ],
      NOW,
    );

    expect(list.map(scheduleId)).toEqual(["due", "today", "later", "a-paused", "b-paused"]);
  });

  it("leaves out finished and expired schedules", () => {
    const list = listScheduledForSidebar(
      [
        schedule("finished", { status: "completed" }),
        schedule("expired", { expiresAt: new Date(2026, 9, 31, 9).toISOString() }),
        schedule("expiring", {
          expiresAt: new Date(2026, 9, 31, 12).toISOString(),
          nextRunAt: new Date(2026, 9, 31, 11).toISOString(),
        }),
      ],
      NOW,
    );

    expect(list.map(scheduleId)).toEqual(["expiring"]);
  });
});

describe("formatScheduledRunTime", () => {
  // Sat Oct 31, 2026 10:00am PDT (UTC-7).
  const PT_NOW = new Date("2026-10-31T17:00:00.000Z");

  it("shows PT time today, weekday within the week, date after, and appends PT off Pacific devices", () => {
    // Same day 8:00pm PDT, overdue 9:00am PDT, Sun Nov 1 9:00am PST (after DST fallback),
    // Fri Nov 6 9:30am PST, Sat Nov 7 9:00am PST, and next year Feb 25 2027 9:00am PST.
    const today = "2026-11-01T03:00:00.000Z";
    const earlierToday = "2026-10-31T16:00:00.000Z";
    const sunday = "2026-11-01T17:00:00.000Z";
    const friday = "2026-11-06T17:30:00.000Z";
    const nextSaturday = "2026-11-07T17:00:00.000Z";
    const nextYear = "2027-02-25T17:00:00.000Z";

    expect(formatScheduledRunTime(today, PT_NOW, "America/Los_Angeles")).toBe("8pm");
    expect(formatScheduledRunTime(earlierToday, PT_NOW, "America/Los_Angeles")).toBe("9am");
    expect(formatScheduledRunTime(sunday, PT_NOW, "America/Los_Angeles")).toBe("Sun 9am");
    expect(formatScheduledRunTime(friday, PT_NOW, "America/Los_Angeles")).toBe("Fri 9:30am");
    expect(formatScheduledRunTime(nextSaturday, PT_NOW, "America/Los_Angeles")).toBe("Nov 7");
    expect(formatScheduledRunTime(nextYear, PT_NOW, "America/Los_Angeles")).toBe("Feb 25, 2027");
    expect(formatScheduledRunTime(null, PT_NOW, "America/Los_Angeles")).toBe("");

    // Non-PT devices show "PT" beside times, and leave date-only labels without a time zone.
    expect(formatScheduledRunTime(today, PT_NOW, "America/New_York")).toBe("8pm PT");
    expect(formatScheduledRunTime(friday, PT_NOW, "UTC")).toBe("Fri 9:30am PT");
    expect(formatScheduledRunTime(nextYear, PT_NOW, "UTC")).toBe("Feb 25, 2027");
  });
});

describe("formatScheduledRunTimes", () => {
  // Sat Dec 5, 2026 3:52pm PST (UTC-8).
  const PT_NOW = new Date("2026-12-05T23:52:00.000Z");

  it("joins active heartbeat times without a prefix, deduplicates, and skips paused schedules", () => {
    const fourPm = "2026-12-06T00:00:00.000Z";
    const eightPm = "2026-12-06T04:00:00.000Z";
    const sunNineAm = "2026-12-06T17:00:00.000Z";
    const sunFivePm = "2026-12-07T01:00:00.000Z";
    const nextSat = "2026-12-12T17:00:00.000Z";

    expect(
      formatScheduledRunTimes(
        [schedule("a", { nextRunAt: fourPm })],
        PT_NOW,
        "America/Los_Angeles",
      ),
    ).toBe("4pm");

    expect(
      formatScheduledRunTimes(
        [
          schedule("b", { nextRunAt: eightPm }),
          schedule("a", { nextRunAt: fourPm }),
          schedule("dup", { nextRunAt: fourPm }),
          schedule("paused", { status: "paused", nextRunAt: sunNineAm }),
        ],
        PT_NOW,
        "America/Los_Angeles",
      ),
    ).toBe("4pm, 8pm");

    expect(
      formatScheduledRunTimes(
        [
          schedule("a", { nextRunAt: fourPm }),
          schedule("b", { nextRunAt: sunNineAm }),
          schedule("c", { nextRunAt: sunFivePm }),
        ],
        PT_NOW,
        "America/Los_Angeles",
      ),
    ).toBe("4pm, Sun 9am, 5pm");

    // Off-PT devices append "PT" once at the end of a time run, and not after date-only entries.
    expect(
      formatScheduledRunTimes(
        [schedule("a", { nextRunAt: fourPm }), schedule("b", { nextRunAt: eightPm })],
        PT_NOW,
        "America/New_York",
      ),
    ).toBe("4pm, 8pm PT");

    expect(
      formatScheduledRunTimes(
        [schedule("a", { nextRunAt: fourPm }), schedule("b", { nextRunAt: nextSat })],
        PT_NOW,
        "America/New_York",
      ),
    ).toBe("4pm PT, Dec 12");
  });

  it("expands multi-time crons into all times in their cycle while respecting limits and expiry", () => {
    const fourPm = "2026-12-06T00:00:00.000Z";
    const monNineAm = "2026-12-07T17:00:00.000Z";

    expect(
      formatScheduledRunTimes(
        [
          schedule("multi", {
            nextRunAt: fourPm,
            cadence: {
              type: "cron",
              expression: "0 9,16,20 * * *",
              timezone: "America/Los_Angeles",
            },
          }),
        ],
        PT_NOW,
        "America/Los_Angeles",
      ),
    ).toBe("4pm, 8pm, Sun 9am");

    expect(
      formatScheduledRunTimes(
        [
          schedule("weekdays", {
            nextRunAt: monNineAm,
            cadence: {
              type: "cron",
              expression: "0 9,16 * * 1-5",
              timezone: "America/Los_Angeles",
            },
          }),
        ],
        PT_NOW,
        "America/Los_Angeles",
      ),
    ).toBe("Mon 9am, 4pm");

    expect(
      formatScheduledRunTimes(
        [
          schedule("minutes", {
            nextRunAt: fourPm,
            cadence: {
              type: "cron",
              expression: "0,30 16 * * *",
              timezone: "America/Los_Angeles",
            },
          }),
        ],
        PT_NOW,
        "America/Los_Angeles",
      ),
    ).toBe("4pm, 4:30pm");

    // One-time and expiring schedules stop at their limit.
    expect(
      formatScheduledRunTimes(
        [
          schedule("one-time", {
            nextRunAt: fourPm,
            maxRuns: 1,
            cadence: {
              type: "cron",
              expression: "0 9,16,20 * * *",
              timezone: "America/Los_Angeles",
            },
          }),
        ],
        PT_NOW,
        "America/Los_Angeles",
      ),
    ).toBe("4pm");

    expect(
      formatScheduledRunTimes(
        [
          schedule("expiring", {
            nextRunAt: fourPm,
            expiresAt: "2026-12-06T02:00:00.000Z",
            cadence: {
              type: "cron",
              expression: "0 9,16,20 * * *",
              timezone: "America/Los_Angeles",
            },
          }),
        ],
        PT_NOW,
        "America/Los_Angeles",
      ),
    ).toBe("4pm");

    // Stepped and interval schedules keep only their next run time.
    expect(
      formatScheduledRunTimes(
        [
          schedule("step", {
            nextRunAt: fourPm,
            cadence: { type: "cron", expression: "*/15 * * * *", timezone: "America/Los_Angeles" },
          }),
        ],
        PT_NOW,
        "America/Los_Angeles",
      ),
    ).toBe("4pm");

    expect(
      formatScheduledRunTimes(
        [
          schedule("every", {
            nextRunAt: fourPm,
            cadence: { type: "every", everyMs: 1_800_000 },
          }),
        ],
        PT_NOW,
        "America/Los_Angeles",
      ),
    ).toBe("4pm");
  });
});

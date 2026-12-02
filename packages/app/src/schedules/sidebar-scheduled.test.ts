import { describe, expect, it } from "vitest";
import type { AggregatedSchedule } from "@/schedules/aggregated-schedules";
import {
  formatScheduledRunTime,
  listScheduledForSidebar,
  listScheduledItemsForSidebar,
} from "@/schedules/sidebar-scheduled";

const NOW = new Date(2026, 9, 31, 10, 0);

function scheduleId(entry: AggregatedSchedule): string {
  return entry.id;
}

function schedule(
  id: string,
  fields: Partial<Pick<AggregatedSchedule, "name" | "status" | "nextRunAt" | "expiresAt">>,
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

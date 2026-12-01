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
  function time(date: Date): string {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  it("shows the time today, the weekday within the week and the date after", () => {
    const today = new Date(2026, 9, 31, 20);
    const sunday = new Date(2026, 10, 1, 9);
    const friday = new Date(2026, 10, 6, 9);
    // Today's weekday again a week out, so it shows the date instead.
    const nextSaturday = new Date(2026, 10, 7, 9);

    expect(formatScheduledRunTime(today.toISOString(), NOW)).toBe(time(today));
    expect(formatScheduledRunTime(new Date(2026, 9, 31, 9).toISOString(), NOW)).toBe(
      time(new Date(2026, 9, 31, 9)),
    );
    expect(formatScheduledRunTime(sunday.toISOString(), NOW)).toBe(
      `${sunday.toLocaleDateString(undefined, { weekday: "short" })} ${time(sunday)}`,
    );
    expect(formatScheduledRunTime(friday.toISOString(), NOW)).toBe(
      `${friday.toLocaleDateString(undefined, { weekday: "short" })} ${time(friday)}`,
    );
    expect(formatScheduledRunTime(nextSaturday.toISOString(), NOW)).toBe(
      nextSaturday.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    );
    expect(formatScheduledRunTime(null, NOW)).toBe("");
  });
});

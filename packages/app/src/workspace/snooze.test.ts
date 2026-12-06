import { describe, expect, test } from "vitest";
import {
  buildSnoozePresets,
  buildWorkspaceSnoozeOptions,
  canSnoozeWorkspace,
  isWorkspaceSnoozed,
  nextSnoozeWakeTime,
  resolveActiveWorkspaceSnoozeWake,
  resolveSnoozedStatusEnteredAt,
} from "./snooze";

// Saturday, November 7 2026, 11:30 AM local time.
const SATURDAY_MORNING = new Date(2026, 10, 7, 11, 30, 15);

function presetTimes(now: Date) {
  return buildSnoozePresets(now).map((preset) => [preset.key, preset.until]);
}

describe("buildSnoozePresets", () => {
  test("offers an hour from now, this evening, tonight, tomorrow morning and next Monday", () => {
    expect(presetTimes(SATURDAY_MORNING)).toEqual([
      ["inOneHour", new Date(2026, 10, 7, 12, 30)],
      ["thisEvening", new Date(2026, 10, 7, 18, 0)],
      ["tonight", new Date(2026, 10, 7, 21, 0)],
      ["tomorrow", new Date(2026, 10, 8, 9, 0)],
      ["nextWeek", new Date(2026, 10, 9, 9, 0)],
    ]);
  });

  test("leaves out this evening once it is under an hour away", () => {
    const keys = buildSnoozePresets(new Date(2026, 10, 7, 17, 15)).map((preset) => preset.key);
    expect(keys).toEqual(["inOneHour", "tonight", "tomorrow", "nextWeek"]);
  });

  test("leaves out tonight once it is under an hour away", () => {
    const keys = buildSnoozePresets(new Date(2026, 10, 7, 20, 15)).map((preset) => preset.key);
    expect(keys).toEqual(["inOneHour", "tomorrow", "nextWeek"]);
  });

  test("leaves out next week when tomorrow is Monday", () => {
    const sunday = new Date(2026, 10, 8, 10, 0);
    expect(buildSnoozePresets(sunday).map((preset) => preset.key)).toEqual([
      "inOneHour",
      "thisEvening",
      "tonight",
      "tomorrow",
    ]);
  });

  test("next week from a Monday is the Monday after", () => {
    const monday = new Date(2026, 10, 9, 10, 0);
    const nextWeek = buildSnoozePresets(monday).find((preset) => preset.key === "nextWeek");
    expect(nextWeek?.until).toEqual(new Date(2026, 10, 16, 9, 0));
  });
});

describe("buildWorkspaceSnoozeOptions", () => {
  const openPr = {
    state: "open",
    url: "https://github.com/acme/repo/pull/42",
    number: 42,
    forge: "github",
  };

  test("orders scheduled update, open PR, then local-time presets", () => {
    const options = buildWorkspaceSnoozeOptions({
      now: SATURDAY_MORNING,
      supportsSnoozeSchedule: true,
      supportsSnoozeChangeRequest: true,
      hasActiveScheduledTask: true,
      prHint: openPr,
    });
    expect(options.map((option) => option.key)).toEqual([
      "untilScheduledUpdate",
      "untilPrUpdate",
      "inOneHour",
      "thisEvening",
      "tonight",
      "tomorrow",
      "nextWeek",
    ]);
    expect(options[0]).toEqual({
      kind: "schedule",
      key: "untilScheduledUpdate",
      choice: { untilWake: true },
    });
    expect(options[1]).toEqual({
      kind: "changeRequest",
      key: "untilPrUpdate",
      choice: { changeRequestUrl: openPr.url },
      changeRequest: { url: openPr.url, number: 42, forge: "github" },
    });
  });

  test("omits scheduled update when unsupported, inactive, or already waiting on a schedule", () => {
    const base = {
      now: SATURDAY_MORNING,
      supportsSnoozeSchedule: true,
      supportsSnoozeChangeRequest: false,
      hasActiveScheduledTask: true,
    };
    expect(
      buildWorkspaceSnoozeOptions({ ...base, supportsSnoozeSchedule: false }).map((o) => o.key),
    ).not.toContain("untilScheduledUpdate");
    expect(
      buildWorkspaceSnoozeOptions({ ...base, hasActiveScheduledTask: false }).map((o) => o.key),
    ).not.toContain("untilScheduledUpdate");
    expect(
      buildWorkspaceSnoozeOptions({ ...base, isWaitingOnSchedule: true }).map((o) => o.key),
    ).not.toContain("untilScheduledUpdate");
  });

  test("omits PR update when unsupported, closed, or already waiting on a PR", () => {
    const base = {
      now: SATURDAY_MORNING,
      supportsSnoozeSchedule: false,
      supportsSnoozeChangeRequest: true,
      hasActiveScheduledTask: false,
      prHint: openPr,
    };
    expect(
      buildWorkspaceSnoozeOptions({ ...base, supportsSnoozeChangeRequest: false }).map(
        (o) => o.key,
      ),
    ).not.toContain("untilPrUpdate");
    expect(
      buildWorkspaceSnoozeOptions({ ...base, prHint: { ...openPr, state: "merged" } }).map(
        (o) => o.key,
      ),
    ).not.toContain("untilPrUpdate");
    expect(
      buildWorkspaceSnoozeOptions({ ...base, isWaitingOnChangeRequest: true }).map((o) => o.key),
    ).not.toContain("untilPrUpdate");
  });
});

describe("canSnoozeWorkspace", () => {
  test("allows Done and Ready to review unpinned workspaces when supported", () => {
    expect(canSnoozeWorkspace({ supportsSnooze: true, pinnedAt: null, statusBucket: "done" })).toBe(
      true,
    );
    expect(
      canSnoozeWorkspace({ supportsSnooze: true, pinnedAt: null, statusBucket: "attention" }),
    ).toBe(true);
  });

  test("disallows active, errored, needs-input, pinned, or unsupported workspaces", () => {
    expect(
      canSnoozeWorkspace({ supportsSnooze: true, pinnedAt: null, statusBucket: "running" }),
    ).toBe(false);
    expect(
      canSnoozeWorkspace({ supportsSnooze: true, pinnedAt: null, statusBucket: "needs_input" }),
    ).toBe(false);
    expect(
      canSnoozeWorkspace({ supportsSnooze: true, pinnedAt: null, statusBucket: "failed" }),
    ).toBe(false);
    expect(
      canSnoozeWorkspace({
        supportsSnooze: true,
        pinnedAt: "2026-11-07T10:00:00.000Z",
        statusBucket: "attention",
      }),
    ).toBe(false);
    expect(
      canSnoozeWorkspace({ supportsSnooze: false, pinnedAt: null, statusBucket: "attention" }),
    ).toBe(false);
  });
});

describe("isWorkspaceSnoozed", () => {
  const later = new Date(2026, 10, 7, 18, 0).toISOString();

  test("hides a done workspace until its snooze passes", () => {
    expect(
      isWorkspaceSnoozed({ statusBucket: "done", snoozedUntil: later }, SATURDAY_MORNING),
    ).toBe(true);
    expect(
      isWorkspaceSnoozed({ statusBucket: "done", snoozedUntil: later }, new Date(2026, 10, 7, 18)),
    ).toBe(false);
  });

  test("shows a workspace that is no longer done", () => {
    expect(
      isWorkspaceSnoozed({ statusBucket: "running", snoozedUntil: later }, SATURDAY_MORNING),
    ).toBe(false);
  });

  test("hides a done workspace with a pending change-request snooze indefinitely", () => {
    const pendingPrSnooze = {
      url: "https://github.com/acme/repo/pull/42",
      wokeAt: null,
      wakeReason: null,
      requiresAttention: false,
    };
    expect(
      isWorkspaceSnoozed(
        { statusBucket: "done", snoozedUntil: null, changeRequestSnooze: pendingPrSnooze },
        new Date(2030, 0, 1),
      ),
    ).toBe(true);
    expect(
      isWorkspaceSnoozed(
        {
          statusBucket: "done",
          snoozedUntil: null,
          changeRequestSnooze: { ...pendingPrSnooze, wokeAt: later },
        },
        SATURDAY_MORNING,
      ),
    ).toBe(false);
    expect(
      isWorkspaceSnoozed(
        { statusBucket: "attention", snoozedUntil: null, changeRequestSnooze: pendingPrSnooze },
        SATURDAY_MORNING,
      ),
    ).toBe(false);
  });
});

describe("resolveSnoozedStatusEnteredAt", () => {
  const finishedAt = new Date(2026, 10, 7, 10, 0);
  const wokeAt = new Date(2026, 10, 7, 18, 0);

  test("a woken workspace re-entered Done when it woke", () => {
    expect(
      resolveSnoozedStatusEnteredAt({
        status: "done",
        enteredAt: finishedAt,
        snoozedUntil: wokeAt.toISOString(),
      }),
    ).toEqual(wokeAt);
  });

  test("a workspace that finished again after waking keeps its own time", () => {
    const finishedAgain = new Date(2026, 10, 7, 19, 0);
    expect(
      resolveSnoozedStatusEnteredAt({
        status: "done",
        enteredAt: finishedAgain,
        snoozedUntil: wokeAt.toISOString(),
      }),
    ).toBe(finishedAgain);
  });

  test("other statuses ignore the snooze", () => {
    expect(
      resolveSnoozedStatusEnteredAt({
        status: "running",
        enteredAt: finishedAt,
        snoozedUntil: wokeAt.toISOString(),
      }),
    ).toBe(finishedAt);
  });

  test("a woken change-request snooze uses its wokeAt timestamp", () => {
    expect(
      resolveSnoozedStatusEnteredAt({
        status: "done",
        enteredAt: finishedAt,
        snoozedUntil: null,
        changeRequestSnooze: {
          url: "https://github.com/acme/repo/pull/42",
          wokeAt: wokeAt.toISOString(),
          wakeReason: "PR merged",
          requiresAttention: false,
        },
      }),
    ).toEqual(wokeAt);
  });

  test("a schedule-snoozed workspace stays snoozed while pending and uses wokeAt once woken", () => {
    const snoozedAt = new Date(2026, 10, 7, 11, 0).toISOString();
    expect(
      isWorkspaceSnoozed(
        {
          statusBucket: "done",
          snoozedUntil: null,
          scheduleSnooze: { snoozedAt, wokeAt: null },
        },
        SATURDAY_MORNING,
      ),
    ).toBe(true);
    expect(
      isWorkspaceSnoozed(
        {
          statusBucket: "attention",
          snoozedUntil: null,
          scheduleSnooze: { snoozedAt, wokeAt: null },
        },
        SATURDAY_MORNING,
      ),
    ).toBe(false);
    expect(
      isWorkspaceSnoozed(
        {
          statusBucket: "done",
          snoozedUntil: null,
          scheduleSnooze: { snoozedAt, wokeAt: wokeAt.toISOString() },
        },
        SATURDAY_MORNING,
      ),
    ).toBe(false);
    expect(
      resolveSnoozedStatusEnteredAt({
        status: "done",
        enteredAt: finishedAt,
        snoozedUntil: null,
        scheduleSnooze: {
          snoozedAt,
          wokeAt: wokeAt.toISOString(),
          wakeReason: "Scheduled update",
          requiresAttention: false,
        },
      }),
    ).toEqual(wokeAt);
  });
});

describe("nextSnoozeWakeTime", () => {
  test("returns the earliest timed snooze still ahead and skips indefinite PR snoozes", () => {
    const evening = new Date(2026, 10, 7, 18, 0);
    expect(
      nextSnoozeWakeTime(
        [
          {
            statusBucket: "done",
            snoozedUntil: null,
            changeRequestSnooze: {
              url: "https://github.com/acme/repo/pull/42",
              wokeAt: null,
            },
          },
          { statusBucket: "done", snoozedUntil: new Date(2026, 10, 8, 9).toISOString() },
          { statusBucket: "done", snoozedUntil: evening.toISOString() },
          { statusBucket: "done", snoozedUntil: new Date(2026, 10, 7, 9).toISOString() },
          { statusBucket: "running", snoozedUntil: new Date(2026, 10, 7, 12).toISOString() },
        ],
        SATURDAY_MORNING,
      ),
    ).toBe(evening.getTime());
  });
});

describe("resolveActiveWorkspaceSnoozeWake", () => {
  const wokeAtIso = "2026-11-07T18:00:00.000Z";
  const wokeAt = new Date(wokeAtIso);

  test("returns timed wake when in attention with snoozeRequiresAttention", () => {
    expect(
      resolveActiveWorkspaceSnoozeWake({
        statusBucket: "attention",
        snoozedUntil: wokeAtIso,
        snoozeRequiresAttention: true,
      }),
    ).toEqual({ kind: "time", wokeAt, reason: null });
  });

  test("returns null outside attention or once acknowledged", () => {
    expect(
      resolveActiveWorkspaceSnoozeWake({
        statusBucket: "done",
        snoozedUntil: wokeAtIso,
        snoozeRequiresAttention: true,
      }),
    ).toBeNull();
    expect(
      resolveActiveWorkspaceSnoozeWake({
        statusBucket: "attention",
        snoozedUntil: wokeAtIso,
        snoozeRequiresAttention: false,
      }),
    ).toBeNull();
  });

  test("returns PR wake reason and schedule wake timestamp when unacknowledged", () => {
    expect(
      resolveActiveWorkspaceSnoozeWake({
        statusBucket: "attention",
        snoozedUntil: null,
        changeRequestSnooze: {
          url: "https://github.com/acme/repo/pull/42",
          wokeAt: wokeAtIso,
          wakeReason: "Changes requested",
          requiresAttention: true,
        },
      }),
    ).toEqual({ kind: "changeRequest", wokeAt, reason: "Changes requested" });

    expect(
      resolveActiveWorkspaceSnoozeWake({
        statusBucket: "attention",
        snoozedUntil: null,
        scheduleSnooze: {
          snoozedAt: "2026-11-07T12:00:00.000Z",
          wokeAt: wokeAtIso,
          wakeReason: "Hourly check",
          requiresAttention: true,
        },
      }),
    ).toEqual({ kind: "schedule", wokeAt, reason: null });
  });
});

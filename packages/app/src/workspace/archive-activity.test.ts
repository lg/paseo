import { describe, expect, it } from "vitest";
import { buildArchiveActivity } from "@/workspace/archive-activity";

function at(month: number, day: number, hour = 12): Date {
  return new Date(2026, month - 1, day, hour);
}

describe("buildArchiveActivity", () => {
  // Sunday, November 8 2026.
  const today = at(11, 8, 9);

  it("lays out weeks from the Sunday three months back through today", () => {
    const activity = buildArchiveActivity([], today);

    // Ninety days back is Monday August 10, so the grid starts on Sunday August 9.
    expect(activity.weeks[0]?.[0]?.date).toEqual(at(8, 9, 0));
    expect(activity.weeks).toHaveLength(14);
    expect(activity.weeks.slice(0, 13).every((week) => week.length === 7)).toBe(true);
    expect(activity.weeks[13]).toHaveLength(1);
  });

  it("counts archives per local day and shades them against the busiest day", () => {
    const activity = buildArchiveActivity(
      [
        ...Array.from({ length: 8 }, () => at(11, 2)),
        at(11, 3, 0),
        at(11, 3, 23),
        at(11, 8, 1),
        at(5, 1),
        at(11, 9, 1),
      ],
      today,
    );
    const day = (date: number) =>
      activity.weeks
        .flat()
        .find((cell) => cell.date.getMonth() === 10 && cell.date.getDate() === date);

    expect(day(2)).toMatchObject({ count: 8, level: 4 });
    expect(day(3)).toMatchObject({ count: 2, level: 1 });
    expect(day(8)).toMatchObject({ count: 1, level: 1 });
    expect(day(4)).toMatchObject({ count: 0, level: 0 });
  });

  it("counts the archives from each day through today", () => {
    const activity = buildArchiveActivity(
      [at(11, 2), at(11, 2), at(11, 5), at(11, 8, 1), at(5, 1)],
      today,
    );
    const since = (date: number) =>
      activity.weeks
        .flat()
        .find((cell) => cell.date.getMonth() === 10 && cell.date.getDate() === date)?.countSince;

    expect(since(8)).toBe(1);
    expect(since(6)).toBe(1);
    expect(since(5)).toBe(2);
    expect(since(2)).toBe(4);
    // May is outside the three months.
    expect(activity.weeks[0]?.[0]?.countSince).toBe(4);
  });

  it("labels the columns where a month starts", () => {
    const activity = buildArchiveActivity([], today);

    expect(activity.months.map(({ column, date }) => [column, date.getMonth() + 1])).toEqual([
      [0, 8],
      [4, 9],
      [8, 10],
      [12, 11],
    ]);
  });

  it("drops the first label when the next month starts one column later", () => {
    // Ninety days before Tuesday December 1 is Wednesday September 2, so the grid starts on
    // Sunday August 30 and September takes the second column.
    const activity = buildArchiveActivity([], at(12, 1));

    expect(activity.weeks[0]?.[0]?.date).toEqual(at(8, 30, 0));
    expect(activity.months.map(({ column, date }) => [column, date.getMonth() + 1])).toEqual([
      [1, 9],
      [5, 10],
      [9, 11],
    ]);
  });
});

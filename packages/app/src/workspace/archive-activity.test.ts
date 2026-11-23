import { describe, expect, it } from "vitest";
import { archiveActivityColumns, buildArchiveActivity } from "@/workspace/archive-activity";

function at(month: number, day: number, hour = 12): Date {
  return new Date(2026, month - 1, day, hour);
}

describe("buildArchiveActivity", () => {
  // Sunday, November 8 2026.
  const today = at(11, 8, 9);

  it("lays out weeks from the Sunday three months back through today", () => {
    const activity = buildArchiveActivity([], today, 90);

    // Ninety days back is Monday August 10, so the grid starts on Sunday August 9.
    expect(activity.weeks[0]?.[0]?.date).toEqual(at(8, 9, 0));
    expect(activity.weeks).toHaveLength(14);
    expect(activity.weeks.slice(0, 13).every((week) => week.length === 7)).toBe(true);
    expect(activity.weeks[13]).toHaveLength(1);
  });

  it("reaches six and twelve months back when asked to", () => {
    const halfYear = buildArchiveActivity([at(2, 1), at(6, 1)], today, 182);
    // 182 days back is Sunday May 10.
    expect(halfYear.weeks[0]?.[0]?.date).toEqual(at(5, 10, 0));
    expect(halfYear.weeks).toHaveLength(27);
    expect(halfYear.weeks[0]?.[0]?.countSince).toBe(1);

    const year = buildArchiveActivity([new Date(2025, 10, 20), at(6, 1)], today, 364);
    // 364 days back is Sunday November 9 2025.
    expect(year.weeks[0]?.[0]?.date).toEqual(new Date(2025, 10, 9));
    expect(year.weeks).toHaveLength(53);
    expect(year.weeks[0]?.[0]?.countSince).toBe(2);
  });

  it("stops a month before the first archive when it could reach further", () => {
    const activity = buildArchiveActivity([at(6, 1), at(11, 2)], today, 364);

    // June 1 is 160 days back. Thirty more is Saturday May 2, so the grid starts on Sunday April 26.
    expect(activity.weeks[0]?.[0]?.date).toEqual(at(4, 26, 0));
    expect(activity.weeks).toHaveLength(29);
    expect(activity.weeks[0]?.[0]?.countSince).toBe(2);
  });

  it("keeps three months when the archives are all newer, or there are none", () => {
    for (const archivedAt of [[at(11, 2)], []]) {
      const activity = buildArchiveActivity(archivedAt, today, 364);

      expect(activity.weeks[0]?.[0]?.date).toEqual(at(8, 9, 0));
      expect(activity.weeks).toHaveLength(14);
    }
  });

  it("never lays out more columns than a range is said to take", () => {
    for (const days of [90, 182, 364]) {
      const columns = Array.from(
        { length: 7 },
        (_, weekday) =>
          buildArchiveActivity([new Date(2020, 0, 1)], at(11, 8 + weekday), days).weeks.length,
      );
      expect(Math.max(...columns)).toBe(archiveActivityColumns(days));
    }
  });

  it("counts archives per local day and shades them in fixed count buckets", () => {
    const repeat = (month: number, date: number, count: number) =>
      Array.from({ length: count }, () => at(month, date));

    const activity = buildArchiveActivity(
      [
        // Outside the 90-day range and in the future: ignored.
        at(5, 1),
        at(11, 9, 1),
        // Bucket boundaries across October and November.
        at(11, 8, 1),
        at(11, 7, 0),
        at(11, 7, 23),
        ...repeat(11, 6, 3),
        ...repeat(11, 5, 5),
        ...repeat(11, 4, 6),
        ...repeat(11, 3, 10),
        ...repeat(11, 2, 11),
        ...repeat(11, 1, 20),
        ...repeat(10, 31, 21),
      ],
      today,
      90,
    );
    const day = (month: number, date: number) =>
      activity.weeks
        .flat()
        .find((cell) => cell.date.getMonth() === month - 1 && cell.date.getDate() === date);

    expect(day(10, 30)).toMatchObject({ count: 0, level: 0 });
    expect(day(11, 8)).toMatchObject({ count: 1, level: 1 });
    expect(day(11, 7)).toMatchObject({ count: 2, level: 1 });
    expect(day(11, 6)).toMatchObject({ count: 3, level: 2 });
    expect(day(11, 5)).toMatchObject({ count: 5, level: 2 });
    expect(day(11, 4)).toMatchObject({ count: 6, level: 3 });
    expect(day(11, 3)).toMatchObject({ count: 10, level: 3 });
    expect(day(11, 2)).toMatchObject({ count: 11, level: 4 });
    expect(day(11, 1)).toMatchObject({ count: 20, level: 4 });
    expect(day(10, 31)).toMatchObject({ count: 21, level: 5 });
  });

  it("counts the archives from each day through today", () => {
    const activity = buildArchiveActivity(
      [at(11, 2), at(11, 2), at(11, 5), at(11, 8, 1), at(5, 1)],
      today,
      90,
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
    const activity = buildArchiveActivity([], today, 90);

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
    const activity = buildArchiveActivity([], at(12, 1), 90);

    expect(activity.weeks[0]?.[0]?.date).toEqual(at(8, 30, 0));
    expect(activity.months.map(({ column, date }) => [column, date.getMonth() + 1])).toEqual([
      [1, 9],
      [5, 10],
      [9, 11],
    ]);
  });
});

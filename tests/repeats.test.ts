import { describe, expect, it } from "vitest";
import { fitsBetween, isRepeatDate, lengthInDays, moveTo, repeatDates, type Repeats } from "@/lib/repeats";
import { momentIn } from "@/lib/time-zone";
import type { EventWhen } from "@/server/data";

const rule = (every: Repeats["every"], until: string | null = null): Repeats => ({ every, until });
const dates = (repeats: Repeats, first: string, from: string, to: string) => repeatDates(repeats, first, { from, to });

const CHICAGO = "America/Chicago";
const timed = (start: string, end: string, timeZone = CHICAGO): EventWhen => ({
  allDay: false,
  startsAt: momentIn(start, timeZone),
  endsAt: momentIn(end, timeZone),
  timeZone,
});

describe("which dates", () => {
  it("falls on every day, week, month or year", () => {
    expect(dates(rule("day"), "2027-01-30", "2027-01-01", "2027-02-02")).toEqual(["2027-01-30", "2027-01-31", "2027-02-01", "2027-02-02"]);
    expect(dates(rule("week"), "2027-01-05", "2027-02-01", "2027-02-20")).toEqual(["2027-02-02", "2027-02-09", "2027-02-16"]);
    expect(dates(rule("month"), "2027-01-05", "2027-11-06", "2028-02-05")).toEqual(["2027-12-05", "2028-01-05", "2028-02-05"]);
    expect(dates(rule("year"), "2027-12-25", "2028-12-01", "2029-01-31")).toEqual(["2028-12-25"]);
  });

  it("uses the last day of a short month, and returns to the 31st", () => {
    expect(dates(rule("month"), "2027-01-31", "2027-01-01", "2027-05-31")).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
    expect(dates(rule("month"), "2028-01-30", "2028-02-01", "2028-02-29")).toEqual(["2028-02-29"]);
  });

  it("moves February 29 to the 28th, and back in a leap year", () => {
    const leap = rule("year");
    expect(dates(leap, "2028-02-29", "2029-02-01", "2029-03-31")).toEqual(["2029-02-28"]);
    expect(dates(leap, "2028-02-29", "2032-02-01", "2032-03-31")).toEqual(["2032-02-29"]);
    expect(dates(leap, "2028-02-29", "2100-02-01", "2100-03-31")).toEqual(["2100-02-28"]);
  });

  it("never falls before the first date or after the last, which is included", () => {
    expect(dates(rule("week", "2027-01-19"), "2027-01-05", "2026-12-01", "2027-03-01")).toEqual(["2027-01-05", "2027-01-12", "2027-01-19"]);
    expect(dates(rule("week", "2027-01-18"), "2027-01-05", "2027-01-13", "2027-03-01")).toEqual([]);
    expect(isRepeatDate(rule("week"), "2027-01-05", "2026-12-29")).toBe(false);
    expect(isRepeatDate(rule("month"), "2027-01-31", "2027-02-28")).toBe(true);
    expect(isRepeatDate(rule("month"), "2027-01-31", "2027-02-27")).toBe(false);
  });

  it("gives the same dates however the days are split up", () => {
    // Compares the shortcut to the right place with simply counting from the start.
    for (const every of ["day", "week", "month", "year"] as const) {
      for (const first of ["2027-01-29", "2027-01-31", "2028-02-29", "2027-12-31"]) {
        const all = dates(rule(every), first, first, "2033-01-01");
        for (let year = 2027; year < 2033; year += 1) {
          for (const [a, b] of [["-01-01", "-02-28"], ["-03-01", "-08-30"], ["-08-31", "-12-31"]]) {
            const [from, to] = [year + a, year + b];
            expect(dates(rule(every), first, from, to)).toEqual(all.filter((date) => date >= from && date <= to));
          }
        }
      }
    }
  });
});

describe("the event on another date", () => {
  it("keeps the clock time when the clocks change", () => {
    const lesson = timed("2027-03-09T16:00", "2027-03-09T17:00");
    expect(lesson).toMatchObject({ startsAt: "2027-03-09T22:00:00.000Z" });
    expect(moveTo(lesson, "2027-03-16")).toEqual(timed("2027-03-16T16:00", "2027-03-16T17:00"));
    expect(moveTo(lesson, "2027-03-16")).toMatchObject({ startsAt: "2027-03-16T21:00:00.000Z" });
  });

  it("follows its own time zone, not the server's or the device's", () => {
    const call = timed("2027-01-05T08:00", "2027-01-05T09:00", "Asia/Tokyo");
    expect(call).toMatchObject({ startsAt: "2027-01-04T23:00:00.000Z" }); // Still Monday elsewhere.
    expect(moveTo(call, "2027-01-12")).toMatchObject({ startsAt: "2027-01-11T23:00:00.000Z", timeZone: "Asia/Tokyo" });
  });

  it("keeps its length across midnight and over several days", () => {
    expect(moveTo(timed("2027-01-05T22:00", "2027-01-06T06:00"), "2027-01-31")).toEqual(timed("2027-01-31T22:00", "2027-02-01T06:00"));
    expect(moveTo({ allDay: true, startDate: "2027-01-29", endDate: "2027-01-31" }, "2027-02-28")).toEqual({
      allDay: true,
      startDate: "2027-02-28",
      endDate: "2027-03-02",
    });
  });

  it("still ends after it starts in an hour that the clocks skip", () => {
    // 2:00 to 3:00 AM doesn't exist in Chicago on March 14, 2027.
    const late = timed("2027-03-13T02:45", "2027-03-13T03:15");
    const skipped = moveTo(late, "2027-03-14");
    if (skipped.allDay) throw new Error("timed");
    expect(Date.parse(skipped.endsAt) - Date.parse(skipped.startsAt)).toBe(30 * 60_000);
    expect(moveTo(late, "2027-03-15")).toEqual(timed("2027-03-15T02:45", "2027-03-15T03:15"));
  });

  it("must be over before the next one begins", () => {
    const night = timed("2027-01-05T22:00", "2027-01-06T06:00");
    expect(fitsBetween(night, "day")).toBe(true);
    expect(fitsBetween(timed("2027-01-05T08:00", "2027-01-06T09:00"), "day")).toBe(false);
    expect(fitsBetween({ allDay: true, startDate: "2027-01-01", endDate: "2027-01-07" }, "week")).toBe(true);
    expect(fitsBetween({ allDay: true, startDate: "2027-01-01", endDate: "2027-01-08" }, "week")).toBe(false);
    // Midnight to midnight is one day, even when that day has 25 hours.
    expect(lengthInDays(timed("2027-11-07T00:00", "2027-11-08T00:00"))).toBe(1);
  });
});

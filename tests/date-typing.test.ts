import { describe, expect, it } from "vitest";
import { dateLayout, readPart, readPasted, stepPart, tidy, toDate, toParts, yearFor } from "@/lib/date-typing";

describe("typing a date", () => {
  it("moves on once a month or day can't be anything else", () => {
    expect(readPart("month", "0")).toEqual({ text: "0", done: false });
    expect(readPart("month", "1")).toEqual({ text: "1", done: false }); // Could still be 10, 11 or 12.
    expect(readPart("month", "01")).toEqual({ text: "01", done: true });
    expect(readPart("month", "12")).toEqual({ text: "12", done: true });
    expect(readPart("month", "3")).toEqual({ text: "03", done: true });
    expect(readPart("day", "3")).toEqual({ text: "3", done: false });
    expect(readPart("day", "4")).toEqual({ text: "04", done: true });
    expect(readPart("day", "31")).toEqual({ text: "31", done: true });
    expect(readPart("year", "202")).toEqual({ text: "202", done: false });
    expect(readPart("year", "2027")).toEqual({ text: "2027", done: true });
  });

  it("starts again with a digit that doesn't fit, and ignores anything else", () => {
    expect(readPart("month", "13")).toEqual({ text: "03", done: true });
    expect(readPart("month", "123")).toEqual({ text: "03", done: true });
    expect(readPart("day", "32")).toEqual({ text: "2", done: false });
    expect(readPart("month", "00")).toEqual({ text: "0", done: false });
    expect(readPart("day", "a")).toEqual({ text: "", done: false });
  });

  it("fills in this year, or next year once the month has passed", () => {
    expect(yearFor(1, "2026-12-30")).toBe("2027");
    expect(yearFor(12, "2026-12-30")).toBe("2026"); // This month hasn't passed.
    expect(yearFor(6, "2027-05-01")).toBe("2027");
    expect(yearFor(4, "2027-05-01")).toBe("2028");
  });

  it("is a date only once it is whole and real", () => {
    expect(toDate({ month: "1", day: "5", year: "2027" })).toBe("2027-01-05");
    expect(toDate({ month: "01", day: "", year: "2027" })).toBeNull();
    expect(toDate({ month: "02", day: "30", year: "2027" })).toBeNull();
    expect(toDate({ month: "02", day: "29", year: "2028" })).toBe("2028-02-29");
    expect(toDate({ month: "01", day: "05", year: "20" })).toBeNull();
    expect(toDate(toParts("2027-01-05"))).toBe("2027-01-05");
    expect(toParts("")).toEqual({ month: "", day: "", year: "" });
  });

  it("tidies a part on leaving it", () => {
    expect(tidy("month", "1")).toBe("01");
    expect(tidy("day", "0")).toBe("");
    expect(tidy("year", "27")).toBe("2027");
    expect(tidy("year", "202")).toBe("202");
  });

  it("steps with the arrow keys, going round at the ends", () => {
    expect(stepPart("month", "12", 1, "2026-12-30")).toBe("01");
    expect(stepPart("day", "01", -1, "2026-12-30")).toBe("31");
    expect(stepPart("year", "2026", 1, "2026-12-30")).toBe("2027");
    expect(stepPart("day", "", 1, "2026-12-30")).toBe("30");
  });

  it("follows the order this device writes dates in", () => {
    expect(dateLayout("en-US")).toEqual({ order: ["month", "day", "year"], mark: "/" });
    expect(dateLayout("en-GB")).toEqual({ order: ["day", "month", "year"], mark: "/" });
    expect(dateLayout("de-DE")).toEqual({ order: ["day", "month", "year"], mark: "." });
  });

  it("takes a whole date that is pasted", () => {
    const { order } = dateLayout("en-US");
    const day = { month: "01", day: "05", year: "2027" };
    expect(readPasted("2027-01-05", order)).toEqual(day);
    expect(readPasted(" 1/5/27 ", order)).toEqual(day);
    expect(readPasted("5.1.2027", dateLayout("de-DE").order)).toEqual(day);
    expect(readPasted("2/30/2027", order)).toBeNull();
    expect(readPasted("05", order)).toBeNull();
  });
});

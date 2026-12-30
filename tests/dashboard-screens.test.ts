import { describe, expect, it } from "vitest";
import { asTree, splitEvents, splitTasks, topLevel, withInside } from "@/lib/dashboards";
import type { EventSummary, TaskSummary } from "@/server/data";

const goal = { id: "goal", parentId: null };
const plan = { id: "plan", parentId: "goal" };
const week = { id: "week", parentId: "plan" };
const trip = { id: "trip", parentId: null };
const list = [goal, plan, trip, week];

describe("dashboards inside dashboards", () => {
  it("lists each one right after the one it is in, with its depth", () => {
    expect(asTree(list).map(({ dashboard, depth }) => [dashboard.id, depth])).toEqual([
      ["goal", 0],
      ["plan", 1],
      ["week", 2],
      ["trip", 0],
    ]);
  });

  it("keeps one whose parent isn't in the list, at the top", () => {
    expect(topLevel([plan, trip])).toEqual([plan, trip]);
    expect(asTree([week, trip])).toHaveLength(2);
  });

  it("finds everything a dashboard can't be put in", () => {
    expect([...withInside(list, "goal")].sort()).toEqual(["goal", "plan", "week"]);
    expect([...withInside(list, "week")]).toEqual(["week"]);
  });
});

describe("what a dashboard shows", () => {
  const task = (id: string, dueDate: string | null, completedAt: string | null = null) =>
    ({ id, dueDate, completedAt }) as TaskSummary;

  it("orders open tasks by date with undated ones last, and finished ones latest first", () => {
    const { open, done } = splitTasks([
      task("undated", null),
      task("later", "2027-02-01"),
      task("old", null, "2026-12-01T10:00:00Z"),
      task("soon", "2027-01-01"),
      task("new", null, "2026-12-30T10:00:00Z"),
    ]);
    expect(open.map(({ id }) => id)).toEqual(["soon", "later", "undated"]);
    expect(done.map(({ id }) => id)).toEqual(["new", "old"]);
  });

  const event = (id: string, startDate: string, endDate: string, repeats: EventSummary["repeats"] = null) =>
    ({ id, repeats, when: { allDay: true, startDate, endDate } }) as EventSummary;

  it("moves an event to the past only once its last day is over", () => {
    const { coming, past } = splitEvents(
      [
        event("over", "2026-12-01", "2026-12-02"),
        event("yesterday", "2026-12-29", "2026-12-29"),
        event("going on", "2026-12-29", "2026-12-30"),
        event("next", "2027-01-05", "2027-01-05"),
      ],
      "2026-12-30",
    );
    expect(coming.map(({ id }) => id)).toEqual(["going on", "next"]);
    expect(past.map(({ id }) => id)).toEqual(["yesterday", "over"]);
  });

  const timed = (id: string, day: string, hour: number, repeats: EventSummary["repeats"] = null) => {
    const [year, month, date] = day.split("-").map(Number);
    const at = (h: number) => new Date(year, month - 1, date, h).toISOString(); // On this device, whatever its time zone.
    return { id, repeats, when: { allDay: false, startsAt: at(hour), endsAt: at(hour + 1), timeZone: "UTC" } } as EventSummary;
  };

  it("lists events by date, whether they have a time or not", () => {
    const { coming, past } = splitEvents(
      [
        event("all day in March", "2027-03-01", "2027-03-01"),
        event("all day tomorrow", "2026-12-31", "2026-12-31"),
        event("old, all day", "2026-12-20", "2026-12-20"),
        timed("late tomorrow", "2026-12-31", 22),
        timed("early tomorrow", "2026-12-31", 8),
        timed("in January", "2027-01-05", 9),
        timed("old, with a time", "2026-12-28", 9),
      ],
      "2026-12-30",
    );
    expect(coming.map(({ id }) => id)).toEqual(["all day tomorrow", "early tomorrow", "late tomorrow", "in January", "all day in March"]);
    expect(past.map(({ id }) => id)).toEqual(["old, with a time", "old, all day"]);
  });

  it("places a repeating event by its next date, not by when it began", () => {
    const { coming } = splitEvents(
      [
        event("every year, next in June", "2020-06-01", "2020-06-01", { every: "year", until: null }),
        timed("every week, next on Friday", "2026-12-04", 9, { every: "week", until: null }),
        event("on Saturday", "2027-01-02", "2027-01-02"),
        event("on Thursday", "2026-12-31", "2026-12-31"),
        event("starts in July", "2027-07-01", "2027-07-01", { every: "month", until: null }),
      ],
      "2026-12-30",
    );
    expect(coming.map(({ id }) => id)).toEqual([
      "on Thursday",
      "every week, next on Friday",
      "on Saturday",
      "every year, next in June",
      "starts in July",
    ]);
  });

  it("keeps a repeating event until its last date, however long ago it began", () => {
    const { coming, past } = splitEvents(
      [
        event("forever", "2020-01-01", "2020-01-01", { every: "week", until: null }),
        event("ends today", "2020-01-01", "2020-01-01", { every: "week", until: "2026-12-30" }),
        event("ended", "2020-01-01", "2020-01-01", { every: "week", until: "2026-12-29" }),
      ],
      "2026-12-30",
    );
    expect(coming.map(({ id }) => id)).toEqual(["forever", "ends today"]);
    expect(past.map(({ id }) => id)).toEqual(["ended"]);
  });
});

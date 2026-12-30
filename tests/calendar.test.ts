import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EventSummary, EventWhen, TaskSummary } from "@/server/data";
import {
  addMonths,
  agendaDays,
  datedTasks,
  daysToLoad,
  eventDays,
  eventTime,
  inHours,
  matching,
  monthWeeks,
  movePeriod,
  onDay,
  periodOf,
  placeHours,
  placeWeek,
  repeatText,
  toEntries,
  weekOf,
} from "@/lib/calendar";
import { moveStart, newTimes, toTimes, toWhen } from "@/lib/event-draft";
import { originalTime } from "@/lib/time-zone";
import { eventInView } from "@/lib/today";
import { changedSince } from "@/lib/use-fresh";

const zone = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "America/Chicago";
});
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const allDay = (startDate: string, endDate = startDate): EventWhen => ({ allDay: true, startDate, endDate });
const timed = (startsAt: string, endsAt: string, timeZone = "America/Chicago"): EventWhen => ({
  allDay: false,
  startsAt,
  endsAt,
  timeZone,
});
const event = (id: string, when: EventWhen, more: Partial<EventSummary> = {}): EventSummary => ({
  id,
  ownerId: "me",
  person: "both",
  visibility: "shared",
  title: id,
  location: "",
  version: 1,
  hasPage: false,
  tagIds: [],
  dashboardId: null,
  when,
  repeats: null,
  date: null,
  ...more,
});
const task = (id: string, dueDate: string | null, completedAt: string | null = null, dueTime: string | null = null): TaskSummary => ({
  id,
  ownerId: "me",
  assigneeId: null,
  repeats: null,
  visibility: "shared",
  title: id,
  dueDate,
  dueTime,
  priority: "normal",
  version: 1,
  completedAt,
  hasPage: false,
  tagIds: [],
  dashboardId: null,
});
const ids = (entries: { key: string }[]) => entries.map((entry) => entry.key);

describe("months", () => {
  it("covers every day of any month in whole weeks from Sunday", () => {
    for (let month = "2026-01-01"; month < "2032-01-01"; month = addMonths(month, 1)) {
      const days = monthWeeks(month).flat();
      expect(days.length % 7).toBe(0);
      expect(new Date(`${days[0]}T00:00:00Z`).getUTCDay()).toBe(0);
      expect(days[0] <= month && days[6] >= month).toBe(true);
      const next = addMonths(month, 1);
      expect(days.at(-7)! < next).toBe(true); // No week that is entirely in the next month.
      expect(new Set(days).size).toBe(days.length);
      expect(days.filter((day) => day >= month && day < next)).toHaveLength(
        (Date.parse(next) - Date.parse(month)) / 86_400_000,
      );
    }
  });

  it("looks 30 days ahead this month, and stays within what one request may ask for", () => {
    expect(agendaDays("2026-12-01", "2026-12-29")).toEqual({ from: "2026-12-01", to: "2027-01-28" });
    expect(agendaDays("2027-02-01", "2026-12-29")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    for (let day = 1; day <= 31; day += 1) {
      const today = `2027-01-${String(day).padStart(2, "0")}`;
      const { from, to } = daysToLoad("2027-01-01", today);
      const agenda = agendaDays("2027-01-01", today);
      expect(from <= agenda.from && to >= agenda.to).toBe(true);
      expect((Date.parse(to) - Date.parse(from)) / 86_400_000).toBeLessThan(100);
    }
  });
});

describe("which day an event is on", () => {
  it("uses this device's zone for timed events, and never moves all-day ones", () => {
    const late = { when: timed("2027-01-15T03:00:00Z", "2027-01-15T04:00:00Z") }; // 9 PM on the 14th in Chicago.
    const birthday = { when: allDay("2027-01-14") };
    expect(eventDays(late)).toEqual({ first: "2027-01-14", last: "2027-01-14" });
    process.env.TZ = "Asia/Tokyo";
    expect(eventDays(late)).toEqual({ first: "2027-01-15", last: "2027-01-15" });
    expect(eventDays(birthday)).toEqual({ first: "2027-01-14", last: "2027-01-14" });
  });

  it("ends at midnight without touching the next day, but one minute more does", () => {
    const until = (end: string) => eventDays({ when: timed("2027-01-15T03:00:00Z", end) }).last;
    expect(until("2027-01-15T06:00:00Z")).toBe("2027-01-14");
    expect(until("2027-01-15T06:01:00Z")).toBe("2027-01-15");
  });

  it("says when it is in words, including at midnight and across days", () => {
    const say = (when: EventWhen) => eventTime({ when }, "2027-01-01").replace(/\s/g, " ");
    expect(say(allDay("2027-01-14"))).toBe("All day");
    expect(say(allDay("2027-01-14", "2027-01-16"))).toMatch(/14.* – .*16/);
    expect(say(timed("2027-01-14T20:00:00Z", "2027-01-14T21:30:00Z"))).toMatch(/^2:00.*3:30 PM$/);
    expect(say(timed("2027-01-15T03:00:00Z", "2027-01-15T06:00:00Z"))).toBe("9:00 PM – 12:00 AM");
    expect(say(timed("2027-01-15T03:00:00Z", "2027-01-15T08:00:00Z"))).toMatch(/14.*9:00 PM – .*15.*2:00 AM$/);
  });

  it("labels the original time zone only when the clocks differ", () => {
    const label = (timeZone: string) => originalTime("2027-01-14T20:00:00Z", timeZone).replace(/\s/g, " ");
    expect(label("America/New_York")).toBe("3:00 PM in New York");
    expect(label("Asia/Tokyo")).toMatch(/Fri.*5:00 AM in Tokyo/); // Already the next day there.
    expect(label("America/Chicago")).toBe("");
    expect(label("US/Central")).toBe(""); // Another name for Chicago, whichever rules a device has.
    expect(label("Not/A_Zone")).toBe("planned in A Zone time");
  });
});

describe("placing a month", () => {
  const week = monthWeeks("2027-01-01")[2]; // 10 to 16 January.

  it("orders a day: several days, all day, by time, tasks, then finished tasks", () => {
    const entries = toEntries(
      [
        event("late", timed("2027-01-14T22:00:00Z", "2027-01-14T23:00:00Z")),
        event("early", timed("2027-01-14T15:00:00Z", "2027-01-14T16:00:00Z")),
        event("birthday", allDay("2027-01-14")),
        event("trip", allDay("2027-01-13", "2027-01-15")),
      ],
      [task("done", "2027-01-14", "2027-01-14T12:00:00Z"), task("open", "2027-01-14"), task("undated", null)],
    );
    expect(ids(onDay(entries, "2027-01-14"))).toEqual(["trip", "birthday", "early", "late", "open", "done"]);
    expect(ids(onDay(entries, "2027-01-16"))).toEqual([]);
  });

  it("cuts long events at the edges of the week", () => {
    const { placed } = placeWeek(toEntries([event("trip", allDay("2027-01-08", "2027-01-20"))], []), week, 3);
    expect(placed).toMatchObject([{ column: 0, span: 7, lane: 0 }]);
  });

  it("never overlaps items, and counts what doesn't fit on each day", () => {
    const events = [
      event("a", allDay("2027-01-10", "2027-01-12")),
      event("b", allDay("2027-01-12", "2027-01-16")),
      event("c", allDay("2027-01-11", "2027-01-13")),
      event("d", allDay("2027-01-12")),
      event("e", allDay("2027-01-12", "2027-01-13")),
      event("f", allDay("2027-01-15")),
    ];
    const entries = toEntries(events, [task("g", "2027-01-16")]);
    const { placed, hidden } = placeWeek(entries, week, 3);
    const cells = placed.flatMap(({ lane, column, span }) =>
      Array.from({ length: span }, (_, i) => `${lane}:${column + i}`),
    );
    expect(new Set(cells).size).toBe(cells.length);
    week.forEach((day, column) => {
      const shown = placed.filter((p) => p.column <= column && column < p.column + p.span).length;
      expect(shown + hidden[column]).toBe(onDay(entries, day).length);
    });
    expect(hidden[2]).toBe(2);
  });

  it("prefers the open list's copy of a task, and keeps old finished ones", () => {
    const reopened = task("x", "2027-01-14");
    const list = datedTasks([reopened, task("none", null)], [
      task("x", "2027-01-14", "2027-01-01T00:00:00Z"),
      task("old", "2027-01-02", "2027-01-02T00:00:00Z"),
    ]);
    expect(list).toHaveLength(2);
    expect(list[0]).toBe(reopened);
  });
});

describe("weeks", () => {
  it("run from Sunday to Saturday, also across a new year and a clock change", () => {
    for (const day of ["2026-12-27", "2026-12-29", "2027-01-02"]) {
      expect(weekOf(day)).toEqual([
        "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02",
      ]);
    }
    expect(weekOf("2027-03-14")).toHaveLength(7); // Clocks change on this Sunday.
    expect(new Set(weekOf("2027-03-14")).size).toBe(7);
  });

  it("move by seven days, and months by one whatever their length", () => {
    expect(movePeriod("week", "2026-12-29", 1)).toBe("2027-01-05");
    expect(movePeriod("week", "2027-01-05", -1)).toBe("2026-12-29");
    expect(movePeriod("month", "2027-01-31", 1)).toBe("2027-02-01");
  });

  it("ask for exactly the days they show", () => {
    const days = { from: "2026-12-27", to: "2027-01-02" };
    expect(periodOf("week", "2026-12-29", "2026-12-29")).toMatchObject({ start: days.from, agenda: days, load: days });
    expect(periodOf("month", "2026-12-29", "2026-12-29").start).toBe("2026-12-01");
  });
});

describe("placing a day's hours", () => {
  const day = "2027-01-12";
  const at = (from: string, to: string) => timed(`${from}:00-06:00`, `${to}:00-06:00`);
  const today = (id: string, from: string, to: string) => event(id, at(`${day}T${from}`, `${day}T${to}`));
  const place = (events: EventSummary[], on = day) =>
    placeHours(toEntries(events, []), on).map(({ entry, ...block }) => ({ id: entry.key, ...block }));

  it("gives an event alone the full width, and lets events that only touch keep it", () => {
    expect(place([today("a", "09:00", "10:00"), today("b", "10:00", "11:30")])).toEqual([
      { id: "a", top: 540, height: 60, column: 0, columns: 1 },
      { id: "b", top: 600, height: 90, column: 0, columns: 1 },
    ]);
  });

  it("shares the width between events that overlap, and reuses a free column", () => {
    const placed = place([today("long", "09:00", "12:00"), today("early", "09:00", "10:00"), today("late", "10:30", "11:00")]);
    expect(placed.map(({ id, column, columns }) => [id, column, columns])).toEqual([
      ["long", 0, 2],
      ["early", 1, 2],
      ["late", 1, 2],
    ]);
  });

  it("never draws two events over each other, or outside the day", () => {
    let seed = 7;
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    const clock = (minutes: number) =>
      `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    for (let round = 0; round < 200; round++) {
      const events = Array.from({ length: 1 + random(9) }, (_, i) => {
        const start = random(1430);
        return today(`e${i}`, clock(start), clock(Math.min(1439, start + 1 + random(240))));
      });
      const blocks = place(events);
      expect(blocks).toHaveLength(events.length);
      for (const [i, a] of blocks.entries()) {
        expect(a.top >= 0 && a.top + a.height <= 1440 && a.column < a.columns).toBe(true);
        for (const b of blocks.slice(i + 1)) {
          const sameTime = a.top < b.top + b.height && b.top < a.top + a.height;
          if (!sameTime) continue;
          expect(a.columns).toBe(b.columns);
          expect(a.column).not.toBe(b.column);
        }
      }
    }
  });

  it("splits a night over both days, and keeps a very short or late event readable", () => {
    const night = event("night", at("2027-01-12T22:00", "2027-01-13T07:00"));
    expect(place([night])).toMatchObject([{ top: 1320, height: 120 }]);
    expect(place([night], "2027-01-13")).toMatchObject([{ top: 0, height: 420 }]);
    expect(place([today("late", "23:55", "23:59")])).toMatchObject([{ top: 1410, height: 30 }]);
  });

  it("leaves all-day events, tasks without a time and events of a day or longer to the rows above", () => {
    const entries = toEntries(
      [event("holiday", allDay(day)), event("trip", at("2027-01-12T09:00", "2027-01-13T09:00")), today("call", "09:00", "10:00")],
      [task("rent", day)],
    );
    expect(ids(entries.filter(inHours))).toEqual(["call"]);
    expect(placeHours(entries, day).map((block) => block.entry.key)).toEqual(["call"]);
  });

  it("puts a task with a time at that time, sharing the width with an event then", () => {
    const at2 = [task("bank", day, null, "14:00"), task("done", day, `${day}T20:00:00Z`, "23:50"), task("tomorrow", "2027-01-13", null, "14:00")];
    const blocks = placeHours(toEntries([today("call", "13:00", "14:30")], at2), day);
    expect(blocks.map(({ entry, top, height, columns }) => [entry.key, top, height, columns])).toEqual([
      ["call", 780, 90, 2],
      ["bank", 840, 30, 2],
      ["done", 1410, 30, 1],
    ]);
  });

  it("lists tasks with a time among the day's events, and the others after them", () => {
    const events = [today("lunch", "12:00", "13:00"), today("film", "20:00", "22:00"), event("holiday", allDay(day))];
    const entries = toEntries(events, [task("any", day), task("bank", day, null, "14:00"), task("call", day, null, "08:30")]);
    expect(ids(entries)).toEqual(["holiday", "call", "lunch", "bank", "film", "any"]);
  });
});

describe("calendar filters", () => {
  const entries = toEntries(
    [
      event("ours", allDay("2027-01-12"), { tagIds: ["home"] }),
      event("mine", allDay("2027-01-12"), { person: "me", tagIds: ["work"] }),
      event("theirs", allDay("2027-01-12"), { person: "them", tagIds: ["home"] }),
    ],
    [
      { ...task("anyone", "2027-01-12"), tagIds: ["home"] },
      { ...task("my task", "2027-01-12"), assigneeId: "me" },
      { ...task("my secret", "2027-01-12"), visibility: "private" },
    ],
  );
  const shown = (person: string | null, tagIds: string[] = []) => ids(matching(entries, { person, tagIds })).sort();

  it("shows shared things for both, or for nobody yet, under either person", () => {
    expect(shown("me")).toEqual(["anyone", "mine", "my secret", "my task", "ours"]);
    expect(shown("them")).toEqual(["anyone", "ours", "theirs"]);
    expect(shown(null)).toHaveLength(6);
  });

  it("needs the person and any one of the tags to match", () => {
    expect(shown(null, ["home"])).toEqual(["anyone", "ours", "theirs"]);
    expect(shown("me", ["home"])).toEqual(["anyone", "ours"]);
    expect(shown("me", ["home", "work"])).toEqual(["anyone", "mine", "ours"]);
  });
});

describe("the event form", () => {
  it("starts with one hour: at 9 on another day, or at the next full hour today", () => {
    const now = new Date("2027-01-14T20:20:00Z"); // 2:20 PM in Chicago.
    expect(newTimes("2027-01-20", now)).toEqual({ allDay: false, start: "2027-01-20T09:00", end: "2027-01-20T10:00" });
    expect(newTimes(null, now)).toMatchObject({ start: "2027-01-14T15:00", end: "2027-01-14T16:00" });
    expect(newTimes(null, new Date("2027-01-15T05:30:00Z"))).toMatchObject({ start: "2027-01-15T00:00" });
  });

  it("starts at the hour that was clicked, today or not", () => {
    const now = new Date("2027-01-12T15:20:00-06:00");
    expect(newTimes("2027-01-14", now, 18)).toMatchObject({ start: "2027-01-14T18:00", end: "2027-01-14T19:00" });
    expect(newTimes("2027-01-12", now, 0)).toMatchObject({ start: "2027-01-12T00:00", end: "2027-01-12T01:00" });
    expect(newTimes("2027-01-12", now, 23)).toMatchObject({ end: "2027-01-13T00:00" });
  });

  it("keeps the length when the start moves, also over a clock change", () => {
    const times = { allDay: false, start: "2027-03-13T23:00", end: "2027-03-14T01:30" };
    expect(moveStart(times, "2027-03-14T00:00")).toMatchObject({ end: "2027-03-14T02:30" });
    expect(moveStart(times, "T23:00")).toEqual({ ...times, start: "T23:00" }); // The date was cleared.
  });

  it("saves back exactly what was opened", () => {
    for (const when of [
      allDay("2027-01-14", "2027-01-16"),
      timed("2027-01-14T20:00:00Z", "2027-01-14T21:00:00Z"),
    ]) {
      const saved = toWhen(toTimes(when), when);
      expect(saved).toEqual(
        when.allDay
          ? when
          : { allDay: false, start: "2027-01-14T14:00", end: "2027-01-14T15:00", timeZone: "America/Chicago" },
      );
    }
  });

  it("keeps the zone an event was planned in when it is edited from another", () => {
    const planned = timed("2027-01-14T20:00:00Z", "2027-01-14T21:00:00Z", "America/New_York");
    const times = toTimes(planned);
    expect(times.start).toBe("2027-01-14T14:00");
    expect(toWhen(moveStart(times, "2027-01-14T16:00"), planned)).toEqual({
      allDay: false,
      start: "2027-01-14T17:00",
      end: "2027-01-14T18:00",
      timeZone: "America/New_York",
    });
    expect(toWhen(times, allDay("2027-01-14"))).toMatchObject({ timeZone: "America/Chicago" });
  });
});

describe("events on Today", () => {
  it("Mine has events for me and for both, and Everyone has all", () => {
    const seen = (person: string, view: "mine" | "everyone") => eventInView({ person }, view, "me");
    expect([seen("me", "mine"), seen("both", "mine"), seen("them", "mine")]).toEqual([true, true, false]);
    expect(seen("them", "everyone")).toBe(true);
  });

  it("points out a new event", () => {
    const first = event("a", allDay("2027-01-14"));
    expect(changedSince([first], [first, event("b", allDay("2027-01-14"))])).toEqual(["b"]);
  });
});

describe("dates of a repeating event", () => {
  const weekly = { every: "week", until: null } as const;
  const on = (day: string, more: Partial<EventSummary> = {}) =>
    event("piano", allDay(day), { date: day, repeats: weekly, ...more });

  it("tells them apart, even when one was moved onto another", () => {
    const entries = toEntries([on("2027-01-05"), { ...on("2027-01-12"), when: allDay("2027-01-05") }], []);
    expect(new Set(ids(onDay(entries, "2027-01-05"))).size).toBe(2);
  });

  it("points out only the date that changed, though they share a version", () => {
    const before = [on("2027-01-05"), on("2027-01-12")];
    const now = [on("2027-01-05", { version: 2 }), on("2027-01-12", { version: 2, title: "Exam" })];
    expect(changedSince(before, now)).toEqual(["piano 2027-01-12"]);
  });

  it("points out every date when all of them changed", () => {
    const now = ["2027-01-05", "2027-01-12"].map((day) => on(day, { version: 2, location: "Hall" }));
    expect(changedSince([on("2027-01-05"), on("2027-01-12")], now)).toHaveLength(2);
  });

  it("says how it repeats", () => {
    expect(repeatText(weekly, "2027-01-01")).toBe("Every week");
    expect(repeatText({ every: "year", until: "2027-03-03" }, "2027-01-01")).toMatch(/^Every year until .*Mar 3/);
  });
});

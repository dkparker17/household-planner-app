import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listActivity, type Origin } from "@/server/data/activity";
import {
  createEvent,
  deleteEvent,
  getEvent,
  listEvents,
  restoreEvent,
  updateEvent,
  type EventChanges,
  type EventResult,
  type NewEvent,
  type PlannerEvent,
  type Which,
} from "@/server/data/events";
import { createTag, deleteTag } from "@/server/data/tags";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, eventDates, events } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";
import { page } from "./helpers/page";

let db: Database;
let owner: Viewer;
let other: Viewer;
let outsider: Viewer;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [owner, other] = await addHousehold(db, "Alex", "Sam");
  [outsider] = await addHousehold(db, "Outsider");
});

const at = (date: string, from = "16:00", to = "17:00") =>
  ({ allDay: false, start: `${date}T${from}`, end: `${date}T${to}`, timeZone: "America/Chicago" }) as const;
const allDay = (startDate: string, endDate = startDate) => ({ allDay: true, startDate, endDate }) as const;
const one = (date: string): Which => ({ scope: "one", date });
const all = (date?: string, reset?: boolean): Which => ({ scope: "all", date, reset });
const WEEKLY = { every: "week", until: null } as const;

async function ok(result: Promise<EventResult>): Promise<PlannerEvent> {
  const done = await result;
  if (!done.ok) throw new Error(done.reason);
  return done.event;
}
/** Tuesdays from January 5, 2027, 4 to 5 PM. */
const add = (input: Partial<NewEvent> = {}, by = owner) =>
  ok(createEvent(db, by, { title: "Piano", visibility: "shared", person: "both", when: at("2027-01-05"), repeats: WEEKLY, ...input }));
const edit = (event: PlannerEvent, changes: EventChanges, which?: Which, by = owner, origin?: Origin) =>
  updateEvent(db, by, event.id, event.version, changes, origin, which);
const remove = (event: PlannerEvent, which?: Which, by = owner, origin?: Origin) => deleteEvent(db, by, event.id, origin, which);
async function list(from = "2027-01-01", to = "2027-01-31", viewer = owner) {
  const found = await listEvents(db, viewer, { from, to });
  if (!found.ok) throw new Error(found.reason);
  return found.events;
}
const start = ({ when }: Pick<PlannerEvent, "when">) => (when.allDay ? when.startDate : when.startsAt.slice(0, 16));
/** For example "2027-01-12 Piano 2027-01-12T22:00". */
const lines = async (...args: Parameters<typeof list>) =>
  (await list(...args)).map((event) => `${event.date} ${event.title} ${start(event)}`);
const saved = async (id: string) => db.select().from(eventDates).where(eq(eventDates.eventId, id)).orderBy(eventDates.date);

describe("listing", () => {
  it("lists a repeating event once for each date, sorted in with the others", async () => {
    await ok(createEvent(db, owner, { title: "Dentist", visibility: "shared", person: "both", when: at("2027-01-13") }));
    await add({ repeats: { every: "week", until: "2027-01-19" } });
    expect(await lines()).toEqual([
      "2027-01-05 Piano 2027-01-05T22:00",
      "2027-01-12 Piano 2027-01-12T22:00",
      "null Dentist 2027-01-13T22:00",
      "2027-01-19 Piano 2027-01-19T22:00",
    ]);
    expect((await list())[0]).toMatchObject({ repeats: { every: "week", until: "2027-01-19" }, version: 1, hasPage: false });
  });

  it("includes one that began before the days asked for, and one years later", async () => {
    await add({ title: "Camp", when: allDay("2027-01-01", "2027-01-05"), repeats: { every: "month", until: null } });
    expect(await lines("2027-03-04", "2027-03-31")).toEqual(["2027-03-01 Camp 2027-03-01"]);
    expect(await lines("2099-12-05", "2099-12-05")).toEqual(["2099-12-01 Camp 2099-12-01"]);
    expect(await lines("2027-03-06", "2027-03-31")).toEqual([]);
  });

  it("lists every date once across a clock change", async () => {
    await add({ when: at("2027-01-04", "22:00", "23:59"), repeats: { every: "day", until: null } });
    // Timed events have a day to spare on each side, counted in UTC, where these are after midnight.
    expect((await list("2027-03-14", "2027-03-14")).map((event) => event.date)).toEqual(["2027-03-12", "2027-03-13", "2027-03-14"]);
    // January 30 to May 11, each once, although the clocks change in between.
    const dates = (await list("2027-02-01", "2027-05-11")).map((event) => event.date);
    expect([dates.length, new Set(dates).size, dates[0], dates.at(-1)]).toEqual([102, 102, "2027-01-30", "2027-05-11"]);
  });

  it("refuses a last day before the first, one too long to fit, and unknown rules", async () => {
    const create = (input: object) => createEvent(db, owner, { title: "x", visibility: "shared", person: "both", when: at("2027-01-05"), ...input } as NewEvent);
    expect(await create({ repeats: { every: "week", until: "2027-01-04" } })).toEqual({ ok: false, reason: "ends_before_start" });
    expect(await create({ when: allDay("2027-01-01", "2027-01-02"), repeats: { every: "day", until: null } })).toEqual({
      ok: false,
      reason: "too_long_to_repeat",
    });
    for (const repeats of [{ every: "hour", until: null }, { every: "week" }, { every: "week", until: "2027-02-30" }, "week"]) {
      expect(await create({ repeats })).toEqual({ ok: false, reason: "invalid" });
    }
  });
});

describe("changing one date", () => {
  it("leaves the rest alone and keeps only what changed", async () => {
    const event = await add({ location: "School", page: page("Bring music") });
    const moved = await ok(edit(event, { when: at("2027-01-13", "17:00", "18:00"), title: "Piano exam" }, one("2027-01-12")));
    expect(moved).toMatchObject({ date: "2027-01-12", title: "Piano exam", location: "School", page: page("Bring music"), version: 2 });
    expect(await lines("2027-01-05", "2027-01-19")).toEqual([
      "2027-01-05 Piano 2027-01-05T22:00",
      "2027-01-12 Piano exam 2027-01-13T23:00",
      "2027-01-19 Piano 2027-01-19T22:00",
    ]);
    // A later change to all of them still reaches the rest of it.
    await ok(edit(moved, { location: "Studio", title: "Piano lesson" }, all()));
    expect(await ok(getEvent(db, owner, event.id, "2027-01-12"))).toMatchObject({ title: "Piano exam", location: "Studio" });
    expect(await ok(getEvent(db, owner, event.id, "2027-01-19"))).toMatchObject({ title: "Piano lesson", location: "Studio" });
  });

  it("finds one that was moved far away, and not on its old day", async () => {
    const event = await add({ repeats: { every: "week", until: "2027-01-19" } });
    await ok(edit(event, { when: allDay("2027-06-01") }, one("2027-01-12")));
    expect(await lines("2027-06-01", "2027-06-01")).toEqual(["2027-01-12 Piano 2027-06-01"]);
    expect((await list()).map((e) => e.date)).toEqual(["2027-01-05", "2027-01-19"]);
  });

  it("changes who it is for, its tags and its notes, and forgets a change that is taken back", async () => {
    const event = await add();
    const tag = await createTag(db, owner, { name: "Music", color: "blue" });
    if (!tag.ok) throw new Error(tag.reason);
    const changed = await ok(edit(event, { person: other.userId, tagIds: [tag.tag.id], page: page("Long page") }, one("2027-01-12"), other));
    expect(changed).toMatchObject({ person: other.userId, tagIds: [tag.tag.id], page: page("Long page") });
    const [, listed] = await list();
    expect(listed).toMatchObject({ person: other.userId, tagIds: [tag.tag.id], hasPage: true });
    expect(listed).not.toHaveProperty("page");

    await deleteTag(db, owner, tag.tag.id);
    expect((await list())[1].tagIds).toEqual([]);
    expect(await ok(getEvent(db, owner, event.id, "2027-01-12"))).toMatchObject({ tagIds: [] });

    await ok(edit(changed, { person: "both", tagIds: [], page: [] }, one("2027-01-12")));
    expect(await saved(event.id)).toEqual([]);
  });

  it("refuses what has to be the same for every date, and dates it doesn't fall on", async () => {
    const event = await add();
    for (const changes of [{ visibility: "private" }, { repeats: null }] as const) {
      expect(await edit(event, changes, one("2027-01-12"))).toEqual({ ok: false, reason: "all_dates_only" });
    }
    for (const date of ["2027-01-13", "2026-12-29"]) {
      expect(await edit(event, { title: "x" }, one(date))).toEqual({ ok: false, reason: "not_found" });
      expect(await remove(event, one(date))).toEqual({ ok: false, reason: "not_found" });
      expect(await getEvent(db, owner, event.id, date)).toEqual({ ok: false, reason: "not_found" });
    }
    const strange = await createTag(db, outsider, { name: "Theirs", color: "blue" });
    if (!strange.ok) throw new Error(strange.reason);
    expect(await edit(event, { tagIds: [strange.tag.id] }, one("2027-01-12"))).toEqual({ ok: false, reason: "unknown_tag" });
    expect(await edit(event, { person: outsider.userId }, one("2027-01-12"))).toEqual({ ok: false, reason: "unknown_person" });
    expect(await saved(event.id)).toEqual([]);
  });

  it("deletes one date and brings it back with its changes", async () => {
    const event = await add();
    const changed = await ok(edit(event, { title: "Recital" }, one("2027-01-12")));
    const deleted = await ok(remove(changed, one("2027-01-12"), other));
    expect(deleted).toMatchObject({ date: "2027-01-12", title: "Recital", version: 3 });
    expect((await list()).map((e) => e.date)).toEqual(["2027-01-05", "2027-01-19", "2027-01-26"]);
    expect(await restoreEvent(db, owner, event.id, 2, "2027-01-12")).toMatchObject({ reason: "conflict" });
    expect(await ok(restoreEvent(db, other, event.id, 3, "2027-01-12"))).toMatchObject({ title: "Recital", version: 4 });
    expect(await restoreEvent(db, owner, event.id, 4, "2027-01-12")).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("changing all dates", () => {
  it("has to be asked for: leaving out which dates is refused", async () => {
    const event = await add();
    expect(await edit(event, { title: "x" })).toEqual({ ok: false, reason: "which_dates" });
    expect(await remove(event)).toEqual({ ok: false, reason: "which_dates" });
    for (const which of [{ scope: "some" }, { scope: "one" }, { scope: "one", date: "2027-02-30" }, "all"]) {
      expect(await edit(event, { title: "x" }, which as never)).toEqual({ ok: false, reason: "invalid" });
    }
    expect(await lines("2027-01-05", "2027-01-05")).toEqual(["2027-01-05 Piano 2027-01-05T22:00"]);
  });

  it("changes the time from any date without losing the earlier ones", async () => {
    const event = await add();
    // March 16 is after the clocks change, so the same clock time is an hour earlier in UTC.
    await ok(edit(event, { when: at("2027-03-16", "18:00", "19:30") }, all("2027-03-16")));
    expect(await lines("2027-01-05", "2027-01-05")).toEqual(["2027-01-05 Piano 2027-01-06T00:00"]);
    expect(await ok(getEvent(db, owner, event.id, "2027-03-16"))).toMatchObject({
      when: { startsAt: "2027-03-16T23:00:00.000Z", endsAt: "2027-03-17T00:30:00.000Z" },
    });
  });

  it("moves every date when one is moved to another day", async () => {
    const event = await add();
    await ok(edit(event, { when: at("2027-01-20") }, all("2027-01-19")));
    expect((await list()).map((e) => e.date)).toEqual(["2027-01-06", "2027-01-13", "2027-01-20", "2027-01-27"]);
    // Without an open date, the times are for the first one.
    await ok(edit({ ...event, version: 2 }, { when: allDay("2027-01-08") }, all()));
    expect((await list("2027-01-01", "2027-01-15")).map(start)).toEqual(["2027-01-08", "2027-01-15"]);
  });

  it("also applies to the open date, even if that had its own value", async () => {
    const event = await add();
    const late = await ok(edit(event, { when: at("2027-01-12", "17:00", "18:00"), location: "Hall" }, one("2027-01-12")));
    await ok(edit(late, { when: at("2027-01-12", "19:00", "20:00") }, all("2027-01-12")));
    expect(await lines("2027-01-10", "2027-01-14")).toEqual(["2027-01-12 Piano 2027-01-13T01:00"]);
    expect(await ok(getEvent(db, owner, event.id, "2027-01-12"))).toMatchObject({ location: "Hall" });
    expect(start(await ok(getEvent(db, owner, event.id, "2027-01-05")))).toBe("2027-01-06T01:00");
  });

  it("warns before resetting dates changed on their own, and keeps them otherwise", async () => {
    const event = await add();
    await ok(edit(event, { title: "Exam" }, one("2027-01-12")));
    let now = await ok(remove(event, one("2027-01-19")));
    now = await ok(edit(now, { when: at("2027-01-05", "15:00", "16:00") }, all()));
    now = await ok(edit(now, { repeats: { every: "week", until: "2027-12-31" } }, all()));
    expect(await saved(event.id)).toHaveLength(2);

    for (const changes of [{ when: at("2027-01-06") }, { repeats: { every: "day", until: null } }, { repeats: null }] as const) {
      expect(await edit(now, changes, all())).toEqual({ ok: false, reason: "resets_dates", count: 2 });
    }
    expect(await saved(event.id)).toHaveLength(2);
    await ok(edit(now, { when: at("2027-01-06") }, all(undefined, true)));
    expect(await saved(event.id)).toEqual([]);
    expect((await list()).map((e) => `${e.date} ${e.title}`)).toEqual(["2027-01-06 Piano", "2027-01-13 Piano", "2027-01-20 Piano", "2027-01-27 Piano"]);
  });

  it("starts and stops repeating", async () => {
    const event = await add({ repeats: null });
    const weekly = await ok(edit(event, { repeats: WEEKLY }));
    expect(await list()).toHaveLength(4);
    expect(await edit(weekly, { repeats: { every: "day", until: null }, when: allDay("2027-01-05", "2027-01-06") }, all())).toEqual({
      ok: false,
      reason: "too_long_to_repeat",
    });
    await ok(edit(weekly, { repeats: null }, all()));
    expect(await lines()).toEqual(["null Piano 2027-01-05T22:00"]);
  });

  it("deletes all of them, and brings all of them back", async () => {
    const event = await add();
    await ok(edit(event, { title: "Exam" }, one("2027-01-12")));
    const deleted = await ok(remove(event, all("2027-01-12")));
    expect(await list()).toEqual([]);
    expect(await getEvent(db, owner, event.id, "2027-01-12")).toEqual({ ok: false, reason: "not_found" });
    await ok(restoreEvent(db, owner, event.id, deleted.version));
    expect((await list()).map((e) => e.title)).toEqual(["Piano", "Exam", "Piano", "Piano"]);
  });
});

describe("who can see and change it", () => {
  it("gives away nothing about a private one, in any way of asking", async () => {
    const event = await add({ title: "Secret", visibility: "private", person: owner.userId });
    await ok(edit(event, { title: "Secret date", when: at("2027-01-14") }, one("2027-01-12")));
    for (const viewer of [other, outsider]) {
      expect(await list("2027-01-01", "2027-01-31", viewer)).toEqual([]);
      const refused = { ok: false, reason: "not_found" };
      expect(await getEvent(db, viewer, event.id, "2027-01-12")).toEqual(refused);
      for (const which of [one("2027-01-12"), one("2027-01-13"), all(), undefined]) {
        expect(await updateEvent(db, viewer, event.id, 2, { title: "x" }, undefined, which)).toEqual(refused);
        expect(await remove(event, which, viewer)).toEqual(refused);
      }
      expect(await restoreEvent(db, viewer, event.id, 2, "2027-01-12")).toEqual(refused);
      expect(await listActivity(db, viewer)).toEqual([]);
    }
  });

  it("can't be made private while one date is for the other person", async () => {
    const event = await add({ person: owner.userId });
    const changed = await ok(edit(event, { person: other.userId }, one("2027-01-12")));
    expect(await edit(changed, { visibility: "private" }, all())).toEqual({ ok: false, reason: "must_be_shared" });
    // Changing the open date with it makes that one theirs again.
    await ok(edit(changed, { visibility: "private", person: owner.userId }, all("2027-01-12")));
    expect(await edit({ ...event, version: 3 }, { person: "both" }, one("2027-01-19"))).toEqual({ ok: false, reason: "must_be_shared" });
    expect(await edit({ ...event, version: 3 }, { visibility: "shared" }, all(), other)).toEqual({ ok: false, reason: "not_found" });
  });

  it("the database refuses a second row for a date, an empty one, a private one, and another household's", async () => {
    const event = await add();
    const row = { householdId: owner.householdId, eventId: event.id, date: "2027-01-12" };
    await db.insert(eventDates).values({ ...row, deleted: true });
    await expect(db.insert(eventDates).values({ ...row, deleted: true })).rejects.toThrow();
    await expect(db.insert(eventDates).values({ ...row, date: "2027-01-19" })).rejects.toThrow();
    await expect(db.insert(eventDates).values({ ...row, date: "2027-01-19", changes: { visibility: "private" } as object })).rejects.toThrow();
    await expect(db.insert(eventDates).values({ ...row, date: "2027-01-19", householdId: outsider.householdId, deleted: true })).rejects.toThrow();
    await expect(db.update(events).set({ repeats: null, repeatUntil: "2027-02-01" }).where(eq(events.id, event.id))).rejects.toThrow();
  });
});

describe("conflicts, history and undo", () => {
  it("refuses a stale edit, and shows the date that was open", async () => {
    const event = await add();
    await ok(edit(event, { title: "Exam" }, one("2027-01-12"), other));
    for (const which of [one("2027-01-12"), all("2027-01-12")]) {
      expect(await edit(event, { title: "Mine" }, which)).toMatchObject({
        reason: "conflict",
        latest: { title: "Exam", date: "2027-01-12", version: 2 },
      });
    }
    await ok(remove(event, one("2027-01-12"), other));
    expect(await edit(event, { title: "Mine" }, one("2027-01-12"))).toEqual({ ok: false, reason: "not_found" });
  });

  it("logs only the date that changed", async () => {
    const event = await add();
    await ok(edit(event, { title: "First" }, one("2027-01-05")));
    await ok(remove(event, one("2027-01-12"), other));
    const [entry] = await listActivity(db, owner);
    expect(entry).toMatchObject({ action: "update", itemId: event.id, title: "Piano", changed: ["dates"], actorId: other.userId });
    // Which dates, but never what they were changed to.
    expect(entry.dates).toEqual([{ date: "2027-01-12", deleted: true }]);
    expect(JSON.stringify(await listActivity(db, owner))).not.toContain("First");
    const log = await db.select().from(activityLog).where(eq(activityLog.itemId, event.id)).orderBy(activityLog.version);
    expect(log[2]).toMatchObject({ before: { dates: { "2027-01-12": null } }, after: { dates: { "2027-01-12": { deleted: true, changes: {} } } } });
    expect(Object.keys(log[2].after.dates as object)).toEqual(["2027-01-12"]);
  });

  it("undoes everything one message did to it, including dates it reset", async () => {
    const event = await add();
    const before = await ok(edit(event, { when: at("2027-01-12", "17:00", "18:00"), title: "Exam" }, one("2027-01-12")));
    const shown = await list();
    const origin: Origin = { source: "claude", batchId: crypto.randomUUID() };
    let now = await ok(edit(before, { title: "Changed" }, one("2027-01-12"), owner, origin));
    now = await ok(remove(now, one("2027-01-19"), owner, origin));
    now = await ok(edit(now, { when: at("2027-01-07"), repeats: { every: "month", until: null } }, all(undefined, true), owner, origin));
    now = await ok(edit(now, { title: "New" }, one("2027-02-07"), owner, origin));
    expect(await undoBatch(db, owner, origin.batchId!)).toEqual({ ok: true, undone: [event.id], skipped: [] });
    expect(await list()).toEqual(shown.map((item) => ({ ...item, version: now.version + 1 })));
    expect((await saved(event.id)).map((row) => row.date)).toEqual(["2027-01-12"]);
  });

  it("leaves it alone if the other person changed any date since", async () => {
    const event = await add();
    const origin: Origin = { source: "claude", batchId: crypto.randomUUID() };
    const now = await ok(remove(event, one("2027-01-12"), owner, origin));
    await ok(edit(now, { title: "Theirs" }, one("2027-01-19"), other));
    expect(await undoBatch(db, owner, origin.batchId!)).toMatchObject({ undone: [], skipped: [{ id: event.id }] });
    expect((await list()).map((e) => e.title)).toEqual(["Piano", "Theirs", "Piano"]);
  });
});

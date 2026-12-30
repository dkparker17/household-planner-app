import { asc, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listActivity, type Origin } from "@/server/data/activity";
import {
  createEvent,
  deleteEvent,
  getEvent,
  listEvents,
  restoreEvent,
  updateEvent,
  type EventResult,
  type NewEvent,
  type PlannerEvent,
} from "@/server/data/events";
import { createTag, deleteTag } from "@/server/data/tags";
import { createTask, getTask } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, events, eventTags } from "@/server/db/schema";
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

const timed = (start: string, end: string, timeZone = "America/Chicago") =>
  ({ allDay: false, start, end, timeZone }) as const;
const allDay = (startDate: string, endDate = startDate) => ({ allDay: true, startDate, endDate }) as const;
const TWO_PM = timed("2027-01-14T14:00", "2027-01-14T15:00");

async function ok(result: Promise<EventResult>): Promise<PlannerEvent> {
  const done = await result;
  if (!done.ok) throw new Error(done.reason);
  return done.event;
}
const add = (input: Partial<NewEvent> = {}, by = owner, origin?: Origin) =>
  ok(createEvent(db, by, { title: "Dentist", visibility: "shared", person: "both", when: TWO_PM, ...input }, origin));
/** Private events have to be for their owner. */
const addPrivate = (input: Partial<NewEvent> = {}) =>
  add({ title: "Secret", visibility: "private", person: owner.userId, ...input });
const stored = async (id: string) => (await db.select().from(events).where(eq(events.id, id)))[0];
async function titles(viewer: Viewer, from = "2027-01-01", to = "2027-01-31") {
  const result = await listEvents(db, viewer, { from, to });
  if (!result.ok) throw new Error(result.reason);
  return result.events.map((event) => event.title);
}
async function tag(name: string) {
  const result = await createTag(db, owner, { name, color: "blue" });
  if (!result.ok) throw new Error(result.reason);
  return result.tag.id;
}
const chat = (): Origin & { batchId: string } => ({ source: "claude", batchId: crypto.randomUUID() });

/** Every way to act on an existing event. A new function that takes an event ID belongs here. */
const actions: Record<string, (viewer: Viewer, event: PlannerEvent) => Promise<EventResult>> = {
  open: (v, e) => getEvent(db, v, e.id),
  edit: (v, e) => updateEvent(db, v, e.id, e.version, { title: "Changed" }),
  move: (v, e) => updateEvent(db, v, e.id, e.version, { when: allDay("2027-02-01") }),
  share: (v, e) => updateEvent(db, v, e.id, e.version, { visibility: "shared" }),
  delete: (v, e) => deleteEvent(db, v, e.id),
};

describe("private events stay private", () => {
  const people = { "the other member": () => other, "someone from another household": () => outsider };

  for (const [name, who] of Object.entries(people)) {
    it(`never lists them for ${name}`, async () => {
      await addPrivate();
      await addPrivate({ title: "Secret day", when: allDay("2027-01-14") });
      expect(await titles(who())).toEqual([]);
      expect(await titles(owner)).toEqual(["Secret day", "Secret"]);
    });

    it.each(Object.entries(actions))(`refuses ${name}: %s`, async (_, act) => {
      const event = await addPrivate();
      const before = await stored(event.id);
      // Exactly the answer given for an event that doesn't exist.
      const missing = await act(who(), { ...event, id: crypto.randomUUID() });
      expect(await act(who(), event)).toEqual(missing);
      expect(missing).toEqual({ ok: false, reason: "not_found" });
      expect(await stored(event.id)).toEqual(before);
    });

    it(`refuses ${name}: undo delete`, async () => {
      const event = await addPrivate();
      const deleted = await ok(deleteEvent(db, owner, event.id));
      expect(await restoreEvent(db, who(), event.id, deleted.version)).toEqual({ ok: false, reason: "not_found" });
    });
  }

  it("doesn't reveal the latest version in a conflict once an event turns private", async () => {
    const event = await add({ person: owner.userId });
    await ok(updateEvent(db, owner, event.id, 1, { visibility: "private", title: "Secret" }));
    expect(await updateEvent(db, other, event.id, 1, { title: "Mine" })).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("shared events", () => {
  it.each(Object.entries(actions))("allows the owner and the other member: %s", async (_, act) => {
    for (const viewer of [owner, other]) expect(await act(viewer, await add())).toMatchObject({ ok: true });
  });

  it.each(Object.entries(actions))("refuses another household: %s", async (_, act) => {
    expect(await act(outsider, await add())).toEqual({ ok: false, reason: "not_found" });
  });

  it("lets only the owner change who can see it", async () => {
    const event = await add({ person: owner.userId });
    expect(await updateEvent(db, other, event.id, 1, { visibility: "private" })).toEqual({
      ok: false,
      reason: "owner_only",
    });
    expect(await updateEvent(db, owner, event.id, 1, { visibility: "private" })).toMatchObject({ ok: true });
  });

  it("refuses an edit made from an old version, and shows the latest", async () => {
    const event = await add();
    const latest = await ok(updateEvent(db, other, event.id, 1, { location: "Main St" }));
    expect(await updateEvent(db, owner, event.id, 1, { title: "Mine" })).toEqual({
      ok: false,
      reason: "conflict",
      latest,
    });
    expect(await updateEvent(db, owner, event.id, undefined as never, { title: "Mine" })).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("who an event is for", () => {
  it("says both in words, and one person by ID", async () => {
    expect((await add()).person).toBe("both");
    expect((await add({ person: other.userId })).person).toBe(other.userId);
  });

  it.each([undefined, null, "", "other", "nobody"])("refuses %j instead of guessing", async (person) => {
    const input = { title: "Dentist", visibility: "shared", person, when: TWO_PM } as NewEvent;
    expect(await createEvent(db, owner, input)).toEqual({ ok: false, reason: "invalid" });
  });

  it("leaves the person alone when an edit doesn't mention them", async () => {
    const event = await add({ person: other.userId });
    const saved = await ok(updateEvent(db, owner, event.id, 1, { title: "New", person: undefined }));
    expect(saved.person).toBe(other.userId);
  });

  it("refuses a private event for the other person or for both", async () => {
    const event = { title: "Party", visibility: "private", when: TWO_PM } as const;
    for (const person of ["both", other.userId]) {
      expect(await createEvent(db, owner, { ...event, person })).toEqual({ ok: false, reason: "must_be_shared" });
      const shared = await add({ person });
      expect(await updateEvent(db, owner, shared.id, 1, { visibility: "private" })).toEqual({
        ok: false,
        reason: "must_be_shared",
      });
      const mine = await addPrivate();
      expect(await updateEvent(db, owner, mine.id, 1, { person })).toEqual({ ok: false, reason: "must_be_shared" });
    }
    const both = await add();
    const hidden = updateEvent(db, owner, both.id, 1, { visibility: "private", person: owner.userId });
    expect(await hidden).toMatchObject({ ok: true });
  });

  it("refuses someone outside the household", async () => {
    const input = { title: "x", visibility: "shared", person: outsider.userId, when: TWO_PM } as const;
    expect(await createEvent(db, owner, input)).toEqual({ ok: false, reason: "unknown_person" });
  });
});

describe("when it happens", () => {
  const startOf = async (when: NewEvent["when"]) => {
    const event = await add({ when });
    return event.when.allDay ? "" : event.when.startsAt;
  };

  it("keeps the exact moment and the zone it was planned in", async () => {
    expect((await add()).when).toEqual({
      allDay: false,
      startsAt: "2027-01-14T20:00:00.000Z",
      endsAt: "2027-01-14T21:00:00.000Z",
      timeZone: "America/Chicago",
    });
  });

  it("follows daylight saving through the year and around the world", async () => {
    expect(await startOf(timed("2027-07-14T14:00", "2027-07-14T15:00"))).toBe("2027-07-14T19:00:00.000Z");
    expect(await startOf(timed("2027-01-14T14:00", "2027-01-14T15:00", "Asia/Kolkata"))).toBe(
      "2027-01-14T08:30:00.000Z",
    );
    expect(await startOf(timed("2027-01-14T09:00", "2027-01-14T10:00", "Pacific/Auckland"))).toBe(
      "2027-01-13T20:00:00.000Z",
    );
  });

  it("moves a time that the clocks skip forward by an hour", async () => {
    // In Chicago, 2:00 becomes 3:00 on 14 March 2027.
    expect(await startOf(timed("2027-03-14T02:30", "2027-03-14T04:00"))).toBe("2027-03-14T08:30:00.000Z");
  });

  it("measures real time across a clock change", async () => {
    const lengths = async (day: string) => {
      const { when } = await add({ when: timed(`${day}T00:30`, `${day}T04:30`) });
      return when.allDay ? 0 : (Date.parse(when.endsAt) - Date.parse(when.startsAt)) / 3_600_000;
    };
    expect(await lengths("2027-03-14")).toBe(3);
    expect(await lengths("2027-11-07")).toBe(5);
  });

  it("allows an event that passes midnight", async () => {
    expect(await add({ when: timed("2027-01-14T22:00", "2027-01-15T01:00") })).toMatchObject({ version: 1 });
  });

  it("keeps all-day events as plain dates", async () => {
    const event = await add({ when: allDay("2027-01-14", "2027-01-16") });
    expect(event.when).toEqual({ allDay: true, startDate: "2027-01-14", endDate: "2027-01-16" });
    expect(await stored(event.id)).toMatchObject({ startsAt: null, endsAt: null, timeZone: null });
  });

  it("switches between timed and all day, leaving nothing behind", async () => {
    const event = await add();
    const day = await ok(updateEvent(db, owner, event.id, 1, { when: allDay("2027-01-14") }));
    expect(day.when).toEqual(allDay("2027-01-14"));
    const back = await ok(updateEvent(db, owner, event.id, 2, { when: TWO_PM }));
    expect(back.when).toEqual(event.when);
    expect(await stored(event.id)).toMatchObject({ startDate: null, endDate: null });
  });

  it.each([
    timed("2027-01-14T14:00", "2027-01-14T14:00"),
    timed("2027-01-14T14:00", "2027-01-13T15:00"),
    allDay("2027-01-14", "2027-01-13"),
  ])("refuses an event that ends before it starts: %j", async (when) => {
    const input = { title: "x", visibility: "shared", person: "both", when } as const;
    expect(await createEvent(db, owner, input)).toEqual({ ok: false, reason: "ends_before_start" });
  });

  it.each([
    timed("2027-01-14T14:00", "2027-01-14T15:00", "Mars/Olympus"),
    // Postgres would read this as five hours behind instead of ahead.
    timed("2027-01-14T14:00", "2027-01-14T15:00", "+05:00"),
    timed("2027-01-14T14:00", "2027-01-14T15:00", ""),
    timed("2027-01-14T14:00Z", "2027-01-14T15:00"),
    timed("2027-02-30T14:00", "2027-03-01T15:00"),
    timed("2027-01-14T24:00", "2027-01-15T15:00"),
    allDay("2027-02-30"),
    { ...TWO_PM, startDate: "2027-01-14" },
    { allDay: true, startDate: "2027-01-14" },
  ])("refuses a time that makes no sense: %j", async (when) => {
    const input = { title: "x", visibility: "shared", person: "both", when } as NewEvent;
    expect(await createEvent(db, owner, input)).toEqual({ ok: false, reason: "invalid" });
  });

  it("accepts every time zone a browser can name", async () => {
    // Which hour each gives isn't compared: Postgres and Node can have different editions of the rules.
    const refused: string[] = [];
    for (const zone of Intl.supportedValuesOf("timeZone")) {
      const when = timed("2027-01-14T14:00", "2027-01-14T15:00", zone);
      const result = await createEvent(db, owner, { title: zone, visibility: "shared", person: "both", when });
      if (!result.ok) refused.push(zone);
    }
    expect(refused).toEqual([]);
  });
});

describe("listing days", () => {
  it("includes events that only partly fall in the range", async () => {
    await add({ title: "Trip", when: allDay("2026-12-30", "2027-01-02") });
    await add({ title: "Later trip", when: allDay("2027-01-31", "2027-02-03") });
    await add({ title: "Before", when: allDay("2026-12-31") });
    await add({ title: "After", when: allDay("2027-02-01") });
    expect(await titles(owner)).toEqual(["Trip", "Later trip"]);
  });

  it.each(["Pacific/Kiritimati", "Etc/GMT+12", "America/Chicago"])(
    "never misses an event on the first or last day in %s",
    async (zone) => {
      await add({ title: "First", when: timed("2027-01-01T00:00", "2027-01-01T00:15", zone) });
      await add({ title: "Last", when: timed("2027-01-31T23:30", "2027-01-31T23:45", zone) });
      expect(await titles(owner)).toEqual(["First", "Last"]);
    },
  );

  it("leaves out deleted events, and says only whether there is a page", async () => {
    await add({ title: "Page", page: page("Bring the form") });
    const gone = await add({ title: "Gone" });
    await ok(deleteEvent(db, owner, gone.id));
    const result = await listEvents(db, other, { from: "2027-01-01", to: "2027-01-31" });
    expect(result).toMatchObject({ ok: true, events: [{ title: "Page", hasPage: true, person: "both" }] });
    expect(JSON.stringify(result)).not.toContain("Bring");
    expect(JSON.stringify(result)).not.toContain(owner.householdId);
  });

  it.each([
    ["2027-01-31", "2027-01-01"],
    ["2027-01-01", "2027-12-31"],
    ["soon", "later"],
    [null, null],
  ])("refuses the range %s to %s", async (from, to) => {
    expect(await listEvents(db, owner, { from, to } as never)).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("checking input", () => {
  it.each([
    { title: " " },
    { title: "x".repeat(201) },
    { title: "a\0b" },
    { location: "x".repeat(201) },
    { location: "a\0b" },
    { ownerId: "x" },
    { householdId: "x" },
    { personId: null },
  ])("refuses %j", async (extra) => {
    const input = { title: "x", visibility: "shared", person: "both", when: TWO_PM, ...extra } as NewEvent;
    expect(await createEvent(db, owner, input)).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses to add an event without saying who can see it", async () => {
    const input = { title: "x", person: "both", when: TWO_PM } as NewEvent;
    expect(await createEvent(db, owner, input)).toEqual({ ok: false, reason: "invalid" });
  });

  it("keeps every block of the page", async () => {
    const blocks = page("# Notes\n\n- [ ] form");
    expect((await add({ page: blocks })).page).toEqual(blocks);
  });
});

describe("the database refuses, even if this code has a bug", () => {
  const insert = (values: Partial<typeof events.$inferInsert>) =>
    db.insert(events).values({
      householdId: owner.householdId,
      ownerId: owner.userId,
      visibility: "shared",
      title: "x",
      allDay: true,
      startDate: "2027-01-14",
      endDate: "2027-01-14",
      ...values,
    });
  const at = new Date("2027-01-14T20:00:00Z");
  const later = new Date("2027-01-14T21:00:00Z");
  const noDates = { startDate: null, endDate: null };

  it("a private event for both, or for the other person", async () => {
    const rule = "events_for_other_or_both_is_shared";
    await expect(insert({ visibility: "private", personId: null })).rejects.toMatchObject({ cause: { constraint: rule } });
    await expect(insert({ visibility: "private", personId: other.userId })).rejects.toMatchObject({
      cause: { constraint: rule },
    });
    await insert({ visibility: "private", personId: owner.userId });
  });

  it("someone from another household", async () => {
    await expect(insert({ personId: outsider.userId })).rejects.toMatchObject({
      cause: { constraint: "events_person_in_household" },
    });
    const foreign = await createTag(db, outsider, { name: "Theirs", color: "blue" });
    const event = await add();
    if (!foreign.ok) throw new Error(foreign.reason);
    const pair = { householdId: owner.householdId, eventId: event.id, tagId: foreign.tag.id };
    await expect(db.insert(eventTags).values(pair)).rejects.toMatchObject({
      cause: { constraint: "event_tags_tag_in_household" },
    });
  });

  it.each([
    ["half timed", { allDay: false, ...noDates, startsAt: at, timeZone: "UTC" }],
    ["timed without a zone", { allDay: false, ...noDates, startsAt: at, endsAt: later }],
    ["both kinds at once", { startsAt: at, endsAt: later, timeZone: "UTC" }],
    ["all day without an end", { endDate: null }],
  ])("%s", async (_, values) => {
    await expect(insert(values)).rejects.toMatchObject({ cause: { constraint: "events_all_day_or_timed" } });
  });

  it("an end before the start", async () => {
    await expect(insert({ endDate: "2027-01-13" })).rejects.toMatchObject({
      cause: { constraint: "events_dates_in_order" },
    });
    const backwards = { allDay: false, ...noDates, startsAt: later, endsAt: at, timeZone: "UTC" };
    await expect(insert(backwards)).rejects.toMatchObject({ cause: { constraint: "events_times_in_order" } });
  });
});

describe("tags", () => {
  it("saves the whole set, and refuses another household's tag", async () => {
    const [health, home] = [await tag("Health"), await tag("Home")];
    const event = await add({ tagIds: [health] });
    const saved = await ok(updateEvent(db, other, event.id, 1, { tagIds: [home] }));
    expect(saved.tagIds).toEqual([home]);
    const foreign = await createTag(db, outsider, { name: "Theirs", color: "blue" });
    if (!foreign.ok) throw new Error(foreign.reason);
    expect(await updateEvent(db, owner, event.id, 2, { tagIds: [foreign.tag.id] })).toEqual({
      ok: false,
      reason: "unknown_tag",
    });
  });

  it("deleting a tag takes it off events without changing their version", async () => {
    const health = await tag("Health");
    const event = await add({ tagIds: [health] });
    await deleteTag(db, other, health);
    expect(await ok(getEvent(db, owner, event.id))).toMatchObject({ tagIds: [], version: 1 });
  });
});

describe("activity and undo", () => {
  const seenBy = async (viewer: Viewer) => (await listActivity(db, viewer)).map((a) => `${a.action} ${a.title}`);

  it("logs every version, and shows events beside tasks", async () => {
    const event = await add();
    await createTask(db, owner, { title: "Buy milk", visibility: "shared" });
    await ok(updateEvent(db, other, event.id, 1, { when: allDay("2027-01-20") }));
    const deleted = await ok(deleteEvent(db, owner, event.id));
    const restored = await ok(restoreEvent(db, owner, event.id, deleted.version));
    expect(restored).toMatchObject({ version: 4, when: allDay("2027-01-20") });
    const log = await db
      .select()
      .from(activityLog)
      .where(eq(activityLog.itemId, event.id))
      .orderBy(asc(activityLog.version));
    expect(log.map((e) => [e.itemType, e.action, e.version])).toEqual([
      ["event", "create", 1],
      ["event", "update", 2],
      ["event", "delete", 3],
      ["event", "restore", 4],
    ]);
    // Sorted, because changes made in the same millisecond can be listed either way round.
    expect((await seenBy(other)).sort()).toEqual([
      "create Buy milk",
      "create Dentist",
      "delete Dentist",
      "restore Dentist",
      "update Dentist",
    ]);
    expect(await seenBy(outsider)).toEqual([]);
  });

  it("never shows entries from while an event was private, even after sharing", async () => {
    const event = await addPrivate();
    expect(await seenBy(other)).toEqual([]);
    await ok(updateEvent(db, owner, event.id, 1, { visibility: "shared" }));
    expect(await seenBy(other)).toEqual([]);
    await ok(updateEvent(db, owner, event.id, 2, { title: "Lunch" }));
    expect(await seenBy(other)).toEqual(["update Lunch"]);
    await ok(updateEvent(db, owner, event.id, 3, { visibility: "private" }));
    expect(await seenBy(other)).toEqual([]);
  });

  it("undoes a message that changed both tasks and events, exactly", async () => {
    const health = await tag("Health");
    const before = await add({ person: other.userId, tagIds: [health], location: "Main St", page: page("Form") });
    const gone = await add({ title: "Gone", when: allDay("2027-01-20", "2027-01-22") });
    const from = chat();
    await ok(updateEvent(db, owner, before.id, 1, { when: allDay("2027-03-01"), person: "both", tagIds: [] }, from));
    await ok(updateEvent(db, owner, before.id, 2, { location: "", page: [] }, from));
    await ok(deleteEvent(db, owner, gone.id, from));
    const made = await add({ title: "New" }, owner, from);
    const task = await createTask(db, owner, { title: "Buy milk", visibility: "shared" }, from);
    if (!task.ok) throw new Error(task.reason);

    const result = await undoBatch(db, owner, from.batchId);
    if (!result.ok) throw new Error(result.reason);
    expect(result.skipped).toEqual([]);
    expect([...result.undone].sort()).toEqual([before.id, gone.id, made.id, task.task.id].sort());
    expect(await ok(getEvent(db, owner, before.id))).toEqual({ ...before, version: 4 });
    expect(await ok(getEvent(db, owner, gone.id))).toEqual({ ...gone, version: 3 });
    expect(await getEvent(db, owner, made.id)).toEqual({ ok: false, reason: "not_found" });
    expect(await getTask(db, owner, task.task.id)).toEqual({ ok: false, reason: "not_found" });
    // Pressing again is harmless.
    expect(await undoBatch(db, owner, from.batchId)).toMatchObject({ ok: true, skipped: [] });
    expect((await ok(getEvent(db, owner, before.id))).version).toBe(4);
  });

  it("skips an event someone else changed since", async () => {
    const from = chat();
    const event = await add({}, owner, from);
    const latest = await ok(updateEvent(db, other, event.id, 1, { title: "Dentist, moved" }));
    expect(await undoBatch(db, owner, from.batchId)).toEqual({
      ok: true,
      undone: [],
      skipped: [{ id: event.id, latest }],
    });
  });

  it("refuses to bring back an event that has changed since", async () => {
    const event = await add();
    await ok(deleteEvent(db, owner, event.id));
    expect(await restoreEvent(db, owner, event.id, 1)).toMatchObject({ ok: false, reason: "conflict" });
    expect(await restoreEvent(db, owner, event.id, undefined as never)).toEqual({ ok: false, reason: "invalid" });
  });
});

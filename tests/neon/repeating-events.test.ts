import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createEvent, deleteEvent, getEvent, listEvents, updateEvent, type NewEvent, type Which } from "@/server/data/events";
import { createTag, deleteTag } from "@/server/data/tags";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { eventDates, events } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { addHousehold } from "../helpers/household";
import { createNeonTestDb } from "../helpers/neon";
import { page } from "../helpers/page";

let a: Database;
let b: Database;
let drop: () => Promise<void>;
let owner: Viewer;
let other: Viewer;

beforeAll(async () => {
  const neon = await createNeonTestDb(2);
  [a, b] = neon.instances;
  drop = neon.drop;
  [owner, other] = await addHousehold(a, "Alex", "Sam");
});
afterAll(() => drop?.());

const at = (date: string, from = "16:00", to = "17:00") =>
  ({ allDay: false, start: `${date}T${from}`, end: `${date}T${to}`, timeZone: "America/Chicago" }) as const;
const one = (date: string): Which => ({ scope: "one", date });
const DATE = "2027-01-12";
async function add(input: Partial<NewEvent> = {}) {
  const event = { title: "Piano", visibility: "shared", person: owner.userId, when: at("2027-01-05"), ...input } as const;
  const result = await createEvent(a, owner, { repeats: { every: "week", until: null }, ...event });
  if (!result.ok) throw new Error(result.reason);
  return result.event;
}
const stored = async (id: string) => (await a.select().from(events).where(eq(events.id, id)))[0];
const dates = async (id: string) => a.select().from(eventDates).where(eq(eventDates.eventId, id));
const rounds = Array.from({ length: 10 }, (_, i) => i + 1);

it("stores, reads and lists the same dates through the real driver", async () => {
  const event = await add({ when: at("2027-03-09") });
  const tag = await createTag(a, owner, { name: "Music", color: "blue" });
  if (!tag.ok) throw new Error(tag.reason);
  const change = { title: "Exam", page: page("Notes"), tagIds: [tag.tag.id], when: at("2027-03-17") };
  await updateEvent(a, owner, event.id, 1, change, undefined, one("2027-03-16"));
  await deleteEvent(a, owner, event.id, undefined, one("2027-03-23"));
  const opened = await getEvent(b, other, event.id, "2027-03-16");
  expect(opened).toMatchObject({ event: { title: "Exam", page: page("Notes"), tagIds: [tag.tag.id], when: { startsAt: "2027-03-17T21:00:00.000Z" } } });
  await deleteTag(a, owner, tag.tag.id);
  // An hour earlier in UTC once the clocks have changed.
  expect(await listEvents(b, other, { from: "2027-03-08", to: "2027-03-31" })).toMatchObject({
    events: [
      { date: "2027-03-09", when: { startsAt: "2027-03-09T22:00:00.000Z" }, hasPage: false },
      { date: "2027-03-16", title: "Exam", tagIds: [], hasPage: true },
      { date: "2027-03-30", when: { startsAt: "2027-03-30T21:00:00.000Z" } },
    ],
  });
  await deleteEvent(a, owner, event.id, undefined, { scope: "all" });
});

it.each(rounds)("two people changing the same date never both win or both save a row (round %i)", async () => {
  const event = await add();
  const results = await Promise.all([
    updateEvent(a, owner, event.id, 1, { title: "Alex's" }, undefined, one(DATE)),
    updateEvent(b, other, event.id, 1, { title: "Sam's" }, undefined, one(DATE)),
  ]);
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  const won = results[0].ok ? "Alex's" : "Sam's";
  expect(results.find((result) => !result.ok)).toMatchObject({ reason: "conflict", latest: { title: won, date: DATE } });
  expect(await dates(event.id)).toMatchObject([{ date: DATE, changes: { title: won } }]);
});

it.each(rounds)("changing one date while all of them move never leaves a stray (round %i)", async () => {
  const event = await add();
  const [single, everything] = await Promise.all([
    updateEvent(a, owner, event.id, 1, { title: "Exam" }, undefined, one(DATE)),
    updateEvent(b, other, event.id, 1, { when: at("2027-01-06") }, undefined, { scope: "all" }),
  ]);
  expect([single.ok, everything.ok].filter(Boolean)).toHaveLength(1);
  expect((await stored(event.id)).version).toBe(2);
  // The date changed on its own exists only if the others didn't move.
  expect(await dates(event.id)).toHaveLength(single.ok ? 1 : 0);
});

it.each(rounds)("making it private while one date goes to the other person never combine (round %i)", async () => {
  const event = await add();
  const [hidden, given] = await Promise.all([
    updateEvent(a, owner, event.id, 1, { visibility: "private" }, undefined, { scope: "all" }),
    updateEvent(b, other, event.id, 1, { person: other.userId }, undefined, one(DATE)),
  ]);
  expect([hidden.ok, given.ok].filter(Boolean)).toHaveLength(1);
  if (hidden.ok) expect(given).toEqual({ ok: false, reason: "not_found" });
  expect(await dates(event.id)).toHaveLength(hidden.ok ? 0 : 1);
});

it.each(rounds)("deleting the same date at once deletes it once (round %i)", async () => {
  const event = await add();
  const results = await Promise.all([
    deleteEvent(a, owner, event.id, undefined, one(DATE)),
    deleteEvent(b, other, event.id, undefined, one(DATE)),
  ]);
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect(results.find((result) => !result.ok)).toEqual({ ok: false, reason: "not_found" });
  expect((await stored(event.id)).version).toBe(2);
});

it.each(rounds)("undoing while the other person changes a date never loses their change (round %i)", async () => {
  const event = await add();
  const origin = { source: "claude", batchId: crypto.randomUUID() } as const;
  await deleteEvent(a, owner, event.id, origin, one(DATE));
  const [undo, edit] = await Promise.all([
    undoBatch(a, owner, origin.batchId),
    updateEvent(b, other, event.id, 2, { title: "Sam's" }, undefined, one("2027-01-19")),
  ]);
  if (!undo.ok) throw new Error(undo.reason);
  expect(edit.ok).toBe(undo.undone.length === 0);
  const theirs = await a.select().from(eventDates).where(and(eq(eventDates.eventId, event.id), eq(eventDates.date, "2027-01-19")));
  expect(theirs).toHaveLength(edit.ok ? 1 : 0);
});

it.each(rounds)("a list never shows a date's new title after the event was made private (round %i)", async () => {
  const event = await add();
  const hide = async () => {
    const hidden = await updateEvent(a, owner, event.id, 1, { visibility: "private" }, undefined, { scope: "all" });
    if (!hidden.ok) throw new Error(hidden.reason);
    await updateEvent(a, owner, event.id, 2, { title: "Secret" }, undefined, one(DATE));
  };
  const look = async () => {
    const seen = [];
    for (let i = 0; i < 6; i += 1) seen.push(await listEvents(b, other, { from: DATE, to: DATE }));
    return JSON.stringify(seen);
  };
  const [, seen] = await Promise.all([hide(), look()]);
  expect(seen).not.toContain("Secret");
  await deleteEvent(a, owner, event.id, undefined, { scope: "all" });
});

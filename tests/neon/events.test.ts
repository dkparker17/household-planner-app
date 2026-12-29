import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createEvent, deleteEvent, listEvents, updateEvent, type NewEvent } from "@/server/data/events";
import { createTag, deleteTag } from "@/server/data/tags";
import { createTask } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { events } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { addHousehold } from "../helpers/household";
import { createNeonTestDb } from "../helpers/neon";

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

const TWO_PM = { allDay: false, start: "2027-01-14T14:00", end: "2027-01-14T15:00", timeZone: "America/Chicago" } as const;
async function add(input: Partial<NewEvent> = {}) {
  const event = { title: "Race", visibility: "shared", person: owner.userId, when: TWO_PM, ...input } as const;
  const result = await createEvent(a, owner, event);
  if (!result.ok) throw new Error(result.reason);
  return result.event;
}
const stored = async (id: string) => (await a.select().from(events).where(eq(events.id, id)))[0];
const rounds = Array.from({ length: 10 }, (_, i) => i + 1);

it("stores and lists the same times through the real driver", async () => {
  const timed = await add();
  const allDay = { allDay: true, startDate: "2027-01-14", endDate: "2027-01-16" } as const;
  const day = await add({ when: allDay });
  expect(timed.when).toMatchObject({ startsAt: "2027-01-14T20:00:00.000Z", endsAt: "2027-01-14T21:00:00.000Z" });
  const list = await listEvents(b, other, { from: "2027-01-14", to: "2027-01-14" });
  expect(list).toMatchObject({ ok: true, events: [{ id: day.id, when: allDay }, { id: timed.id, when: timed.when }] });
  const unknown = { ...TWO_PM, timeZone: "Mars/Olympus" };
  expect(await updateEvent(a, owner, timed.id, 1, { when: unknown })).toEqual({ ok: false, reason: "invalid" });
});

it.each(rounds)("making private and changing it to both at once never combine (round %i)", async () => {
  const event = await add();
  const [hidden, both] = await Promise.all([
    updateEvent(a, owner, event.id, 1, { visibility: "private" }),
    updateEvent(b, other, event.id, 1, { person: "both" }),
  ]);
  const row = await stored(event.id);
  expect(row.version).toBe(2);
  if (hidden.ok) {
    // The loser learns nothing about an event they can no longer see.
    expect(both).toEqual({ ok: false, reason: "not_found" });
    expect(row).toMatchObject({ visibility: "private", personId: owner.userId });
  } else {
    expect(hidden).toMatchObject({ reason: "conflict", latest: { person: "both" } });
    expect(both).toMatchObject({ ok: true });
    expect(row).toMatchObject({ visibility: "shared", personId: null });
  }
});

it.each(rounds)("deleting a tag while it is being added is always clean (round %i)", async (round) => {
  const tag = await createTag(a, owner, { name: `Tag ${round}`, color: "blue" });
  if (!tag.ok) throw new Error(tag.reason);
  const event = await add();
  const [saved, deleted] = await Promise.all([
    updateEvent(a, owner, event.id, 1, { tagIds: [tag.tag.id] }),
    deleteTag(b, other, tag.tag.id),
  ]);
  expect(deleted.ok).toBe(true);
  if (!saved.ok) expect(saved).toEqual({ ok: false, reason: "unknown_tag" });
});

it.each(rounds)("undoing tasks and events twice at once changes each only once (round %i)", async () => {
  const event = await add();
  const from = { source: "claude", batchId: crypto.randomUUID() } as const;
  await deleteEvent(a, owner, event.id, from);
  const task = await createTask(a, owner, { title: "Race", visibility: "shared" }, from);
  if (!task.ok) throw new Error(task.reason);
  const results = await Promise.all([undoBatch(a, owner, from.batchId), undoBatch(b, owner, from.batchId)]);
  for (const result of results) expect(result).toEqual({ ok: true, undone: [task.task.id, event.id], skipped: [] });
  expect(await stored(event.id)).toMatchObject({ version: 3, deletedAt: null });
});

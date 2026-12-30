import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createEvent, deleteEvent, updateEvent } from "@/server/data/events";
import { listLinks, setLinked, type ItemRef } from "@/server/data/links";
import { createTask } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, links } from "@/server/db/schema";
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

const rounds = Array.from({ length: 10 }, (_, i) => i + 1);
async function pair(): Promise<[ItemRef, ItemRef]> {
  const task = await createTask(a, owner, { title: "T", visibility: "shared" });
  const when = { allDay: true, startDate: "2027-01-14", endDate: "2027-01-14" } as const;
  const event = await createEvent(a, owner, { title: "E", visibility: "shared", person: owner.userId, when });
  if (!task.ok || !event.ok) throw new Error("setup failed");
  return [{ type: "task", id: task.task.id }, { type: "event", id: event.event.id }];
}
const seen = async (viewer: Viewer, item: ItemRef) => {
  const found = await listLinks(a, viewer, item);
  return found.ok ? found.links.length : found.reason;
};

it.each(rounds)("both people linking the same pair at once makes one link (round %i)", async () => {
  const [task, event] = await pair();
  const answers = await Promise.all([
    setLinked(a, owner, task, event, true),
    setLinked(b, other, event, task, true),
  ]);
  expect(answers.map((answer) => answer.ok && answer.changed).sort()).toEqual([false, true]);
  expect(await seen(other, task)).toBe(1);
});

it.each(rounds)("linking while an end is hidden or deleted is always clean (round %i)", async (round) => {
  const [task, event] = await pair();
  const [linked] = await Promise.all([
    setLinked(b, other, task, event, true),
    round % 2 ? updateEvent(a, owner, event.id, 1, { visibility: "private" }) : deleteEvent(a, owner, event.id),
  ]);
  if (!linked.ok) expect(linked.reason).toBe("not_found");
  expect(await seen(other, task)).toBe(0);
});

it.each(rounds)("undoing while the other person unlinks doesn't deadlock or log twice (round %i)", async () => {
  const [task, event] = await pair();
  const batchId = crypto.randomUUID();
  await setLinked(a, owner, task, event, true, { source: "claude", batchId });
  const [undo, unlink] = await Promise.all([undoBatch(a, owner, batchId), setLinked(b, other, event, task, false)]);
  expect([undo.ok, unlink.ok]).toEqual([true, true]);
  const [link] = await a.select().from(links).where(eq(task.id < event.id ? links.aId : links.bId, task.id));
  expect(link).toMatchObject({ version: 2, removedAt: expect.any(Date) });
  const log = await a.select().from(activityLog).where(and(eq(activityLog.itemType, "link"), eq(activityLog.itemId, link.id)));
  expect(log).toHaveLength(2);
});

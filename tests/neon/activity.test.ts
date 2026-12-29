import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Origin } from "@/server/data/activity";
import { createTask, setTaskCompleted, updateTask, type Task } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, tasks } from "@/server/db/schema";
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

async function changedByChat(count: number): Promise<{ made: Task[]; batchId: string }> {
  const from: Origin & { batchId: string } = { source: "claude", batchId: crypto.randomUUID() };
  const made = await Promise.all(
    Array.from({ length: count }, async () => {
      const task = await createTask(a, owner, { title: "Before", visibility: "shared" });
      if (!task.ok) throw new Error(task.reason);
      const changed = await updateTask(a, owner, task.task.id, 1, { title: "By Claude" }, from);
      if (!changed.ok) throw new Error(changed.reason);
      return changed.task;
    }),
  );
  return { made, batchId: from.batchId };
}
const stored = async (id: string) => (await a.select().from(tasks).where(eq(tasks.id, id)))[0];
const versions = async (id: string) =>
  (await a.select({ v: activityLog.version }).from(activityLog).where(eq(activityLog.itemId, id)))
    .map((e) => e.v)
    .sort();

const rounds = Array.from({ length: 10 }, (_, i) => i + 1);

it.each(rounds)("undoing never overwrites an edit made at the same moment (round %i)", async () => {
  const { made, batchId } = await changedByChat(1);
  const [task] = made;
  const [undo, edit] = await Promise.all([
    undoBatch(a, owner, batchId),
    updateTask(b, other, task.id, task.version, { title: "By Sam" }),
  ]);
  if (!undo.ok) throw new Error(undo.reason);
  // Exactly one wins, and the other is told.
  expect(undo.undone).toEqual(edit.ok ? [] : [task.id]);
  expect((await stored(task.id)).title).toBe(edit.ok ? "By Sam" : "Before");
  expect(await versions(task.id)).toEqual([1, 2, 3]);
});

it.each(rounds)("two presses at once undo several tasks exactly once (round %i)", async () => {
  const { made, batchId } = await changedByChat(3);
  const ids = made.map((task) => task.id).sort();
  const results = await Promise.all([undoBatch(a, owner, batchId), undoBatch(b, owner, batchId)]);
  for (const result of results) expect(result).toEqual({ ok: true, undone: ids, skipped: [] });
  for (const id of ids) expect(await versions(id)).toEqual([1, 2, 3]);
});

it.each(rounds)("completing during an undo leaves one entry per version (round %i)", async () => {
  const { made, batchId } = await changedByChat(1);
  const [task] = made;
  const [, completed] = await Promise.all([
    undoBatch(a, owner, batchId),
    setTaskCompleted(b, other, task.id, true),
  ]);
  expect(completed).toMatchObject({ ok: true, changed: true });
  const row = await stored(task.id);
  expect(row.completedAt).not.toBeNull();
  expect(await versions(task.id)).toEqual(Array.from({ length: row.version }, (_, i) => i + 1));
});

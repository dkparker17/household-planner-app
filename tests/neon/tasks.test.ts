import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTask, setTaskCompleted, updateTask, type Task } from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
import { tasks } from "@/server/db/schema";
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

async function add(): Promise<Task> {
  const result = await createTask(a, owner, { title: "Race", visibility: "shared" });
  if (!result.ok) throw new Error(result.reason);
  return result.task;
}
const stored = async (id: string) => (await a.select().from(tasks).where(eq(tasks.id, id)))[0];

const rounds = Array.from({ length: 10 }, (_, i) => i + 1);

it.each(rounds)("making private and assigning at once never combine (round %i)", async () => {
  const task = await add();
  const [hidden, assigned] = await Promise.all([
    updateTask(a, owner, task.id, task.version, { visibility: "private" }),
    updateTask(b, other, task.id, task.version, { assigneeId: other.userId }),
  ]);
  const row = await stored(task.id);
  expect(row.version).toBe(2);
  if (hidden.ok) {
    // The loser learns nothing about a task they can no longer see.
    expect(assigned).toEqual({ ok: false, reason: "not_found" });
    expect(row).toMatchObject({ visibility: "private", assigneeId: null });
  } else {
    expect(hidden).toMatchObject({ reason: "conflict", latest: { assigneeId: other.userId } });
    expect(assigned).toMatchObject({ ok: true });
    expect(row).toMatchObject({ visibility: "shared", assigneeId: other.userId });
  }
});

it.each(rounds)("making private and assigning to both at once never combine (round %i)", async () => {
  const task = await add();
  const [hidden, both] = await Promise.all([
    updateTask(a, owner, task.id, task.version, { visibility: "private" }),
    updateTask(b, other, task.id, task.version, { assigneeId: "both" }),
  ]);
  const row = await stored(task.id);
  expect(row.version).toBe(2);
  expect([hidden.ok, both.ok].filter(Boolean)).toHaveLength(1);
  expect(row).toMatchObject(
    hidden.ok ? { visibility: "private", forBoth: false } : { visibility: "shared", forBoth: true },
  );
});

it.each(rounds)("completing never fails because of an edit at the same moment (round %i)", async () => {
  const task = await add();
  const [edited, completed] = await Promise.all([
    updateTask(a, owner, task.id, task.version, { title: "Edited" }),
    setTaskCompleted(b, other, task.id, true),
  ]);
  expect(completed).toMatchObject({ ok: true, changed: true });
  const row = await stored(task.id);
  expect(row.completedAt).not.toBeNull();
  // Whichever way the edit went, the result says so truthfully.
  expect(row.title).toBe(edited.ok ? "Edited" : "Race");
});

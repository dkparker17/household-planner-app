import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDashboard, updateDashboard } from "@/server/data/dashboards";
import { listLinks, setLinked } from "@/server/data/links";
import { createTag, deleteTag } from "@/server/data/tags";
import { createTask, setTaskCompleted, undoTask, updateTask, type NewTask, type Task } from "@/server/data/tasks";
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

const TODAY = new Date().toISOString().slice(0, 10);
const rounds = Array.from({ length: 10 }, (_, i) => i + 1);

/** Each round uses its own title, so its copies are easy to find. */
async function add(input: Partial<NewTask> = {}): Promise<Task> {
  const values = { title: crypto.randomUUID(), visibility: "shared", dueDate: TODAY, repeats: { every: "week" }, ...input } as const;
  const result = await createTask(a, owner, values);
  if (!result.ok) throw new Error(result.reason);
  return result.task;
}
const finish = (db: Database, by: Viewer, task: { id: string }) => setTaskCompleted(db, by, task.id, true, undefined, TODAY);
const open = ({ title }: Task) =>
  a.select().from(tasks).where(and(eq(tasks.title, title), isNull(tasks.deletedAt), isNull(tasks.completedAt)));

it.each(rounds)("both people finishing it at once creates one (round %i)", async () => {
  const task = await add();
  const results = await Promise.all([finish(a, owner, task), finish(b, other, task)]);
  expect(results.map((result) => result.ok && "changed" in result && result.changed).sort()).toEqual([false, true]);
  expect(await open(task)).toHaveLength(1);
});

it.each(rounds)("finishing it while the other person undoes leaves exactly one open (round %i)", async () => {
  const task = await add();
  const done = await finish(a, owner, task);
  if (!done.ok) throw new Error(done.reason);
  await Promise.all([undoTask(a, owner, task.id, "complete", done.task.version), finish(b, other, task)]);
  expect(await open(task)).toHaveLength(1);
});

it.each(rounds)("opening it again never removes an edit made at that moment (round %i)", async () => {
  const task = await add();
  await finish(a, owner, task);
  const [next] = await open(task);
  const [, edited] = await Promise.all([
    setTaskCompleted(a, owner, task.id, false),
    updateTask(b, other, next.id, 1, { priority: "high" }),
  ]);
  const [row] = await a.select().from(tasks).where(eq(tasks.id, next.id));
  if (edited.ok) expect(row).toMatchObject({ priority: "high", deletedAt: null });
  else expect(row.deletedAt).not.toBeNull();
});

it.each(rounds)("finishing it never fails because its tag is deleted (round %i)", async () => {
  const tag = await createTag(a, owner, { name: crypto.randomUUID().slice(0, 30), color: "green" });
  if (!tag.ok) throw new Error(tag.reason);
  const task = await add({ tagIds: [tag.tag.id] });
  const [done, deleted] = await Promise.all([finish(a, owner, task), deleteTag(b, other, tag.tag.id)]);
  expect([done.ok, deleted.ok]).toEqual([true, true]);
  expect(await open(task)).toHaveLength(1);
});

it.each(rounds)("the next one never ends up in a dashboard that turns private (round %i)", async () => {
  const made = await createDashboard(a, owner, { title: "Home", visibility: "shared", icon: "home" });
  if (!made.ok) throw new Error(made.reason);
  const { id, version } = made.dashboard;
  const task = await add({ dashboardId: id });
  const [done, hidden] = await Promise.all([
    finish(a, other, task),
    updateDashboard(b, owner, id, version, { visibility: "private" }, undefined, { takeOut: true }),
  ]);
  expect([done.ok, hidden.ok]).toEqual([true, true]);
  expect((await open(task)).map((next) => next.dashboardId)).toEqual([null]);
});

it.each(rounds)("a link added at that moment is on the next one, or was added after (round %i)", async () => {
  const [task, linked] = [await add(), await add()];
  const ref = (id: string) => ({ type: "task" as const, id });
  const [done, link] = await Promise.all([finish(a, owner, task), setLinked(b, other, ref(task.id), ref(linked.id), true)]);
  expect([done.ok, link.ok]).toEqual([true, true]);
  const [next] = await open(task);
  const found = await listLinks(a, owner, ref(next.id));
  expect(found.ok && found.links.length).toBeLessThanOrEqual(1);
  expect(await listLinks(a, owner, ref(task.id))).toMatchObject({ links: [{ id: linked.id }] });
});

import { and, asc, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listActivity, type Origin } from "@/server/data/activity";
import {
  createTask,
  deleteTask,
  getTask,
  setTaskCompleted,
  undoTask,
  updateTask,
  type NewTask,
  type Result,
  type Task,
} from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";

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

async function ok(result: Promise<Result>): Promise<Task> {
  const done = await result;
  if (!done.ok) throw new Error(done.reason);
  return done.task;
}
const add = (input: Partial<NewTask> = {}, origin?: Origin) =>
  ok(createTask(db, owner, { title: "Buy milk", visibility: "shared", ...input }, origin));
const open = (task: Task, viewer = owner) => ok(getTask(db, viewer, task.id));
const entries = (task: Task) =>
  db.select().from(activityLog).where(eq(activityLog.itemId, task.id)).orderBy(asc(activityLog.version));
const seenBy = async (viewer: Viewer) => (await listActivity(db, viewer)).map((a) => `${a.action} ${a.title}`);

describe("recording", () => {
  it("adds one entry for every version of a task", async () => {
    const task = await add();
    await ok(updateTask(db, other, task.id, 1, { title: "Oat milk" }));
    await ok(setTaskCompleted(db, owner, task.id, true));
    await ok(undoTask(db, owner, task.id, "complete", 3));
    await ok(setTaskCompleted(db, owner, task.id, true));
    await ok(setTaskCompleted(db, owner, task.id, false));
    await ok(deleteTask(db, owner, task.id));
    await ok(undoTask(db, owner, task.id, "delete", 7));
    const log = await entries(task);
    expect(log.map((e) => e.action)).toEqual([
      "create",
      "update",
      "complete",
      "reopen",
      "complete",
      "reopen",
      "delete",
      "restore",
    ]);
    expect(log.map((e) => e.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await open(task)).version).toBe(8);
    expect(log[1]).toMatchObject({
      actorId: other.userId,
      itemOwnerId: owner.userId,
      source: "user",
      batchId: null,
      before: { title: "Buy milk" },
      after: { title: "Oat milk" },
    });
  });

  it("adds nothing when a change is refused or does nothing", async () => {
    const task = await add();
    await updateTask(db, owner, task.id, 9, { title: "Stale" });
    await updateTask(db, other, task.id, 1, { visibility: "private" });
    await setTaskCompleted(db, owner, task.id, false);
    await deleteTask(db, outsider, task.id);
    expect(await entries(task)).toHaveLength(1);
  });

  it("saves neither the change nor the entry if the entry can't be written", async () => {
    const task = await add();
    const broken = { source: "claude" } as unknown as Origin; // No batch, which the database refuses.
    await expect(updateTask(db, owner, task.id, 1, { title: "Lost" }, broken)).rejects.toThrow();
    await expect(add({ title: "Lost" }, broken)).rejects.toThrow();
    expect(await open(task)).toMatchObject({ title: "Buy milk", version: 1 });
    const lost = and(eq(tasks.householdId, owner.householdId), eq(tasks.title, "Lost"));
    expect(await db.select().from(tasks).where(lost)).toEqual([]);
  });

  it("copes with half an emoji, which JSON columns refuse", async () => {
    const task = await add({ title: "Broken \ud83e" });
    expect(await entries(task)).toHaveLength(1);
  });
});

describe("who can see an entry", () => {
  it("never shows a private task's entries to anyone else", async () => {
    await add({ title: "Gift", visibility: "private" });
    expect(await seenBy(owner)).toEqual(["create Gift"]);
    expect(await seenBy(other)).toEqual([]);
    expect(await seenBy(outsider)).toEqual([]);
  });

  it("keeps private entries hidden after the task is shared, including the sharing itself", async () => {
    const task = await add({ visibility: "private" });
    await ok(updateTask(db, owner, task.id, 1, { visibility: "shared" }));
    expect(await seenBy(other)).toEqual([]);
    await ok(setTaskCompleted(db, owner, task.id, true));
    expect(await seenBy(other)).toEqual(["complete Buy milk"]);
    expect(await seenBy(owner)).toHaveLength(3);
  });

  it("hides everything from the other person once a shared task becomes private", async () => {
    const task = await add();
    expect(await seenBy(other)).toEqual(["create Buy milk"]);
    await ok(updateTask(db, owner, task.id, 1, { visibility: "private", title: "Secret" }));
    expect(await seenBy(other)).toEqual([]);
    expect(await seenBy(owner)).toHaveLength(2);
  });

  it("still hides the private period if the task is shared again later", async () => {
    const task = await add();
    await ok(updateTask(db, owner, task.id, 1, { visibility: "private", title: "Secret" }));
    await ok(updateTask(db, owner, task.id, 2, { notes: "Hidden" }));
    await ok(updateTask(db, owner, task.id, 3, { visibility: "shared", title: "Party" }));
    // Not the two switches, nor the edit between them.
    expect(await seenBy(other)).toEqual(["create Party"]);
    expect(await seenBy(owner)).toHaveLength(4);
  });

  it("shows a shared task's deletion to both, and nothing to another household", async () => {
    const task = await add();
    await ok(deleteTask(db, other, task.id));
    for (const viewer of [owner, other]) {
      expect((await seenBy(viewer)).sort()).toEqual(["create Buy milk", "delete Buy milk"]);
    }
    expect(await seenBy(outsider)).toEqual([]);
  });

  it("sends the names of changed fields, never their old or new values", async () => {
    const task = await add();
    await ok(updateTask(db, owner, task.id, 1, { notes: "A long page", priority: "high" }));
    const [latest] = (await listActivity(db, other)).filter((a) => a.action === "update");
    expect(latest.changed).toEqual(["notes", "priority"]);
    expect(Object.keys(latest).sort()).toEqual(
      ["action", "actorId", "changed", "createdAt", "id", "itemId", "itemType", "source", "title"].sort(),
    );
    expect(JSON.stringify(latest)).not.toContain("A long page");
  });
});

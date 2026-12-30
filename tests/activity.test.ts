import { and, asc, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listActivity, type Origin } from "@/server/data/activity";
import { createTag, deleteTag } from "@/server/data/tags";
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
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, tasks } from "@/server/db/schema";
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

async function ok(result: Promise<Result>): Promise<Task> {
  const done = await result;
  if (!done.ok) throw new Error(done.reason);
  return done.task;
}
const add = (input: Partial<NewTask> = {}, origin?: Origin) =>
  ok(createTask(db, owner, { title: "Buy milk", visibility: "shared", ...input }, origin));
const chat = (): Origin & { batchId: string } => ({ source: "claude", batchId: crypto.randomUUID() });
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

describe("undoing who a task is for", () => {
  it("puts both back, and puts one person back", async () => {
    for (const [was, now] of [["both", other.userId], [other.userId, "both"], [null, "both"]] as const) {
      const task = await add({ assigneeId: was });
      const from = chat();
      await ok(updateTask(db, owner, task.id, 1, { assigneeId: now }, from));
      expect(await undoBatch(db, owner, from.batchId)).toMatchObject({ ok: true, undone: [task.id] });
      expect((await open(task)).assigneeId).toBe(was);
    }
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
    await ok(updateTask(db, owner, task.id, 2, { page: page("Hidden") }));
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
    await ok(updateTask(db, owner, task.id, 1, { page: page("A long page"), priority: "high" }));
    const [latest] = (await listActivity(db, other)).filter((a) => a.action === "update");
    expect(latest.changed).toEqual(["blocks", "blocksText", "priority"]);
    expect(Object.keys(latest).sort()).toEqual(
      ["action", "actorId", "changed", "createdAt", "dates", "id", "itemId", "itemType", "source", "title"].sort(),
    );
    expect(JSON.stringify(latest)).not.toContain("A long page");
  });
});

describe("undoing a chat message", () => {
  it("restores every kind of change at once", async () => {
    const red = await createTag(db, owner, { name: crypto.randomUUID().slice(0, 8), color: "coral" });
    if (!red.ok) throw new Error(red.reason);
    const edited = await add({ title: "Edit me", page: page("Page"), dueDate: "2027-03-14", tagIds: [red.tag.id] });
    const finished = await add({ title: "Finish me" });
    const removed = await add({ title: "Delete me" });
    const from = chat();
    const created = await add({ title: "New" }, from);
    await ok(
      updateTask(
        db,
        owner,
        edited.id,
        1,
        { title: "Edited", page: [], dueDate: null, priority: "high", assigneeId: other.userId, tagIds: [] },
        from,
      ),
    );
    await ok(setTaskCompleted(db, owner, finished.id, true, from));
    await ok(deleteTask(db, owner, removed.id, from));

    const result = await undoBatch(db, owner, from.batchId);
    if (!result.ok) throw new Error(result.reason);
    expect(result.skipped).toEqual([]);
    expect(result.undone.sort()).toEqual([edited.id, finished.id, removed.id, created.id].sort());
    expect(await open(edited)).toEqual({ ...edited, version: 3 });
    expect(await open(finished)).toEqual({ ...finished, version: 3 });
    expect(await open(removed)).toEqual({ ...removed, version: 3 });
    expect(await getTask(db, owner, created.id)).toEqual({ ok: false, reason: "not_found" });
  });

  it("returns to how the task was before several changes in one message", async () => {
    const task = await add({ title: "First", priority: "high" });
    const from = chat();
    await ok(updateTask(db, owner, task.id, 1, { title: "Second" }, from));
    await ok(updateTask(db, owner, task.id, 2, { title: "Third", priority: "normal" }, from));
    await ok(setTaskCompleted(db, owner, task.id, true, from));
    await undoBatch(db, owner, from.batchId);
    expect(await open(task)).toEqual({ ...task, version: 5 });
  });

  it("puts back the exact time a task was completed", async () => {
    const task = await add();
    const done = await ok(setTaskCompleted(db, owner, task.id, true));
    const from = chat();
    await ok(setTaskCompleted(db, owner, task.id, false, from));
    await undoBatch(db, owner, from.batchId);
    expect((await open(task)).completedAt).toBe(done.completedAt);
  });

  it("skips a task changed since, says which, and still undoes the rest", async () => {
    const [kept, undone] = [await add({ title: "Kept" }), await add({ title: "Undone" })];
    const from = chat();
    await ok(updateTask(db, owner, kept.id, 1, { title: "By Claude" }, from));
    await ok(updateTask(db, owner, undone.id, 1, { title: "By Claude" }, from));
    const latest = await ok(updateTask(db, other, kept.id, 2, { page: page("Mine") }));
    expect(await undoBatch(db, owner, from.batchId)).toEqual({
      ok: true,
      undone: [undone.id],
      skipped: [{ id: kept.id, latest }],
    });
    expect(await open(kept)).toEqual(latest);
    expect(await open(undone)).toMatchObject({ title: "Undone" });
  });

  it("skips a task someone else changed in the middle of the message", async () => {
    const task = await add();
    const from = chat();
    await ok(updateTask(db, owner, task.id, 1, { title: "By Claude" }, from));
    await ok(updateTask(db, other, task.id, 2, { page: page("Mine") }));
    await ok(setTaskCompleted(db, owner, task.id, true, from));
    expect(await undoBatch(db, owner, from.batchId)).toMatchObject({ undone: [], skipped: [{ id: task.id }] });
    expect(await open(task)).toMatchObject({ title: "By Claude", page: page("Mine"), version: 4 });
  });

  it("reveals nothing about a task the other person has since hidden", async () => {
    const task = await add();
    const from = chat();
    await ok(updateTask(db, other, task.id, 1, { title: "By Claude" }, from));
    await ok(updateTask(db, owner, task.id, 2, { visibility: "private", title: "Secret" }));
    expect(await undoBatch(db, other, from.batchId)).toEqual({
      ok: true,
      undone: [],
      skipped: [{ id: task.id, latest: null }],
    });
    expect(await open(task)).toMatchObject({ title: "Secret", version: 3 });
  });

  it("is harmless when pressed twice, and records a person, not Claude", async () => {
    const task = await add();
    const from = chat();
    await ok(updateTask(db, owner, task.id, 1, { title: "By Claude" }, from));
    const first = await undoBatch(db, owner, from.batchId);
    expect(first).toEqual({ ok: true, undone: [task.id], skipped: [] });
    expect(await undoBatch(db, owner, from.batchId)).toEqual(first);
    const log = await entries(task);
    expect(log.map((e) => [e.action, e.source])).toEqual([
      ["create", "user"],
      ["update", "claude"],
      ["undo", "user"],
    ]);
  });

  it("restores the rest of a task when one of its tags has been deleted", async () => {
    const made = await Promise.all(
      ["Home", "Work"].map((name) => createTag(db, owner, { name, color: "green" })),
    );
    const [home, work] = made.map((r) => (r.ok ? r.tag.id : ""));
    const task = await add({ tagIds: [home, work] });
    const from = chat();
    await ok(updateTask(db, owner, task.id, 1, { title: "By Claude", tagIds: [] }, from));
    await deleteTag(db, owner, work);
    expect(await undoBatch(db, owner, from.batchId)).toMatchObject({ undone: [task.id] });
    expect(await open(task)).toMatchObject({ title: "Buy milk", tagIds: [home] });
  });

  it("belongs only to the person who sent the message", async () => {
    const task = await add();
    const from = chat();
    await ok(updateTask(db, owner, task.id, 1, { title: "By Claude" }, from));
    for (const viewer of [other, outsider]) {
      expect(await undoBatch(db, viewer, from.batchId)).toEqual({ ok: false, reason: "not_found" });
    }
    expect(await undoBatch(db, owner, crypto.randomUUID())).toEqual({ ok: false, reason: "not_found" });
    expect(await undoBatch(db, owner, "everything")).toEqual({ ok: false, reason: "invalid" });
    expect(await open(task)).toMatchObject({ title: "By Claude" });
  });
});

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTag, deleteTag, listTags, updateTag, type NewTag, type Tag } from "@/server/data/tags";
import {
  createTask,
  deleteTask,
  getTask,
  listTasks,
  setTaskCompleted,
  undoTask,
  updateTask,
  type NewTask,
  type Task,
} from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
import { tags, tasks, taskTags } from "@/server/db/schema";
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

async function addTag(name: string, by = owner): Promise<Tag> {
  const result = await createTag(db, by, { name, color: "blue" });
  if (!result.ok) throw new Error(result.reason);
  return result.tag;
}
async function addTask(input: Partial<NewTask> = {}, by = owner): Promise<Task> {
  const result = await createTask(db, by, { title: "Task", visibility: "shared", ...input });
  if (!result.ok) throw new Error(result.reason);
  return result.task;
}
const names = async (viewer: Viewer) => (await listTags(db, viewer)).map((t) => t.name);

describe("the household's tags", () => {
  it("are one list that both people can see and change", async () => {
    const health = await addTag("Health");
    await addTag("errands", other);
    expect(await names(owner)).toEqual(["errands", "Health"]);
    expect(await updateTag(db, other, health.id, { name: "Medical", color: "coral" })).toEqual({
      ok: true,
      tag: { id: health.id, name: "Medical", color: "coral" },
    });
    expect(await deleteTag(db, other, health.id)).toMatchObject({ ok: true });
    expect(await names(owner)).toEqual(["errands"]);
  });

  it("are out of reach for another household, which gets the same answer as for a missing tag", async () => {
    const tag = await addTag("Health");
    const missing = { ok: false, reason: "not_found" };
    expect(await names(outsider)).toEqual([]);
    expect(await updateTag(db, outsider, tag.id, { name: "Mine" })).toEqual(missing);
    expect(await deleteTag(db, outsider, tag.id)).toEqual(missing);
    expect(await deleteTag(db, outsider, crypto.randomUUID())).toEqual(missing);
    expect(await names(owner)).toEqual(["Health"]);
  });

  it("can't share a name within a household, whatever the case or spacing", async () => {
    const taken = { ok: false, reason: "name_taken" };
    await addTag("Health");
    const errands = await addTag("Errands");
    expect(await createTag(db, other, { name: " HEALTH ", color: "green" })).toEqual(taken);
    expect(await updateTag(db, owner, errands.id, { name: "health" })).toEqual(taken);
    expect(await updateTag(db, owner, errands.id, { name: "ERRANDS" })).toMatchObject({ ok: true });
    expect(await createTag(db, outsider, { name: "Health", color: "green" })).toMatchObject({ ok: true });
  });

  it.each([
    { name: "  " },
    { name: "x".repeat(41) },
    { name: "null\0" },
    { color: "#ff0000" as "blue" },
    { householdId: "sneaky" } as object,
  ])("refuses bad values cleanly (case %#)", async (bad) => {
    const tag = await addTag("Fine");
    const invalid = { ok: false, reason: "invalid" };
    expect(await createTag(db, owner, { name: "Ok", color: "blue", ...bad } as NewTag)).toEqual(invalid);
    expect(await updateTag(db, owner, tag.id, bad)).toEqual(invalid);
    expect(await updateTag(db, owner, tag.id, {})).toEqual(invalid);
    expect(await deleteTag(db, owner, "nope")).toEqual(invalid);
  });
});

describe("tags on tasks", () => {
  it("are saved, listed, replaced as a set and cleared", async () => {
    const [a, b] = [await addTag("A"), await addTag("B")];
    const both = [a.id, b.id].sort();
    const task = await addTask({ tagIds: [b.id, a.id, b.id] });
    expect(task.tagIds).toEqual(both);
    expect((await listTasks(db, other))[0].tagIds).toEqual(both);
    expect(await getTask(db, other, task.id)).toMatchObject({ task: { tagIds: both } });

    const one = await updateTask(db, other, task.id, task.version, { tagIds: [b.id] });
    expect(one).toMatchObject({ ok: true, task: { tagIds: [b.id], version: 2 } });
    expect(await updateTask(db, owner, task.id, 2, { tagIds: [] })).toMatchObject({ task: { tagIds: [] } });
  });

  it("are left alone by every other change, including delete and undo", async () => {
    const tag = await addTag("A");
    const { id } = await addTask({ tagIds: [tag.id] });
    const kept = { ok: true, task: { tagIds: [tag.id] } };
    expect(await updateTask(db, owner, id, 1, { title: "New" })).toMatchObject(kept);
    expect(await setTaskCompleted(db, owner, id, true)).toMatchObject(kept);
    expect(await deleteTask(db, owner, id)).toMatchObject(kept);
    expect(await undoTask(db, owner, id, "delete", 4)).toMatchObject(kept);
    expect(await getTask(db, owner, id)).toMatchObject(kept);
  });

  it("follow the version check, and a conflict returns the latest tags", async () => {
    const [a, b] = [await addTag("A"), await addTag("B")];
    const task = await addTask();
    await updateTask(db, other, task.id, 1, { tagIds: [a.id] });
    expect(await updateTask(db, owner, task.id, 1, { tagIds: [b.id] })).toMatchObject({
      reason: "conflict",
      latest: { tagIds: [a.id] },
    });
  });

  it("refuse another household's tag exactly like a missing one, and save nothing", async () => {
    const [mine, theirs] = [await addTag("Mine"), await addTag("Theirs", outsider)];
    const refusal = { ok: false, reason: "unknown_tag" };
    const task = await addTask({ tagIds: [mine.id] });
    for (const id of [theirs.id, crypto.randomUUID()]) {
      expect(await updateTask(db, owner, task.id, 1, { title: "x", tagIds: [mine.id, id] })).toEqual(refusal);
      expect(await createTask(db, owner, { title: "x", visibility: "shared", tagIds: [id] })).toEqual(refusal);
    }
    expect(await getTask(db, owner, task.id)).toEqual({ ok: true, task });
    expect(await listTasks(db, owner)).toHaveLength(1);
  });

  it("disappear when the tag is deleted, without changing the task or its version", async () => {
    const [a, b] = [await addTag("A"), await addTag("B")];
    const task = await addTask({ tagIds: [a.id, b.id] });
    await deleteTag(db, other, a.id);
    expect(await getTask(db, owner, task.id)).toEqual({ ok: true, task: { ...task, tagIds: [b.id] } });
  });
});

describe("tags never grant access or give hidden tasks away", () => {
  it("keeps a private task hidden when it shares a tag with a shared one", async () => {
    const tag = await addTag("Health");
    const secret = await addTask({ title: "Secret", visibility: "private", tagIds: [tag.id] });
    await addTask({ title: "Shared", tagIds: [tag.id] });
    expect((await listTasks(db, other)).map((t) => t.title)).toEqual(["Shared"]);
    expect(await updateTask(db, other, secret.id, 1, { tagIds: [] })).toEqual({ ok: false, reason: "not_found" });
    expect(await getTask(db, owner, secret.id)).toMatchObject({ task: { tagIds: [tag.id] } });
  });

  it("says nothing about how a tag is used when listing or deleting it", async () => {
    const tag = await addTag("Health");
    const unused = await addTag("Unused");
    await addTask({ visibility: "private", tagIds: [tag.id] });
    const listed = await listTags(db, other);
    expect(listed.map((t) => Object.keys(t).sort())).toEqual(Array(2).fill(["color", "id", "name"]));
    expect(await deleteTag(db, other, tag.id)).toEqual({ ok: true, tag });
    expect(await deleteTag(db, other, unused.id)).toEqual({ ok: true, tag: unused });
  });
});

describe("the database enforces the household by itself", () => {
  const refusedBy = (constraint: string) => ({ cause: expect.objectContaining({ constraint }) });

  it("refuses a link between a task and another household's tag, whichever household it claims", async () => {
    const theirs = await addTag("Theirs", outsider);
    const task = await addTask();
    const link = { taskId: task.id, tagId: theirs.id };
    await expect(
      db.insert(taskTags).values({ ...link, householdId: owner.householdId }),
    ).rejects.toMatchObject(refusedBy("task_tags_tag_in_household"));
    await expect(
      db.insert(taskTags).values({ ...link, householdId: outsider.householdId }),
    ).rejects.toMatchObject(refusedBy("task_tags_task_in_household"));
  });

  it("refuses blank names, unknown colors and repeated names", async () => {
    const tag = { householdId: owner.householdId, name: "A", color: "blue" } as const;
    await db.insert(tags).values(tag);
    await expect(db.insert(tags).values({ ...tag, name: "a" })).rejects.toMatchObject(
      refusedBy("tags_household_name_unique"),
    );
    await expect(db.insert(tags).values({ ...tag, name: " " })).rejects.toMatchObject(refusedBy("tags_name_length"));
    await expect(
      db.insert(tags).values({ ...tag, name: "B", color: "red" as "blue" }),
    ).rejects.toMatchObject(refusedBy("tags_color_known"));
  });

  it("removes a task's tag links with the task", async () => {
    const tag = await addTag("A");
    const task = await addTask({ tagIds: [tag.id] });
    await db.delete(tasks).where(eq(tasks.id, task.id));
    expect(await db.$count(taskTags, eq(taskTags.tagId, tag.id))).toBe(0);
  });
});

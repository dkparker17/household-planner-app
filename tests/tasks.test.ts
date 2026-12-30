import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTask,
  deleteTask,
  getTask,
  listFinishedTasks,
  listTasks,
  setTaskCompleted,
  undoTask,
  updateTask,
  type NewTask,
  type Task,
} from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
import { tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";
import { page } from "./helpers/page";

let db: Database;
let owner: Viewer;
let other: Viewer;
let outsider: Viewer;

// One database for the file. Each test gets its own household inside it.
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [owner, other] = await addHousehold(db, "Alex", "Sam");
  [outsider] = await addHousehold(db, "Outsider");
});

async function add(input: Partial<NewTask> = {}, by = owner): Promise<Task> {
  const result = await createTask(db, by, { title: "Buy milk", visibility: "shared", ...input });
  if (!result.ok) throw new Error(result.reason);
  return result.task;
}
const stored = async (id: string) => (await db.select().from(tasks).where(eq(tasks.id, id)))[0];
const titles = async (viewer: Viewer) => (await listTasks(db, viewer)).map((t) => t.title);

/** Every way to act on an existing task. A new function that takes a task ID belongs here. */
const actions: Record<string, (viewer: Viewer, task: Task) => Promise<{ ok: boolean }>> = {
  open: (v, t) => getTask(db, v, t.id),
  edit: (v, t) => updateTask(db, v, t.id, t.version, { title: "Changed" }),
  share: (v, t) => updateTask(db, v, t.id, t.version, { visibility: "shared" }),
  complete: (v, t) => setTaskCompleted(db, v, t.id, true),
  delete: (v, t) => deleteTask(db, v, t.id),
  "undo complete": (v, t) => undoTask(db, v, t.id, "complete", t.version),
};

describe("private tasks stay private", () => {
  const people = { "the other member": () => other, "someone from another household": () => outsider };

  it.each(Object.entries(people))("never lists them for %s", async (_, who) => {
    await add({ title: "Secret", visibility: "private" });
    expect(await titles(who())).toEqual([]);
    expect(await titles(owner)).toEqual(["Secret"]);
  });

  for (const [name, who] of Object.entries(people)) {
    it.each(Object.entries(actions))(`refuses ${name}: %s`, async (_, act) => {
      const task = await add({ visibility: "private" });
      const before = await stored(task.id);
      // Exactly the answer given for a task that doesn't exist.
      const missing = await act(who(), { ...task, id: crypto.randomUUID() });
      expect(await act(who(), task)).toEqual(missing);
      expect(missing).toEqual({ ok: false, reason: "not_found" });
      expect(await stored(task.id)).toEqual(before);
    });

    it(`refuses ${name}: undo delete`, async () => {
      const task = await add({ visibility: "private" });
      const deleted = await deleteTask(db, owner, task.id);
      if (!deleted.ok) throw new Error(deleted.reason);
      expect(await undoTask(db, who(), task.id, "delete", deleted.task.version)).toEqual({
        ok: false,
        reason: "not_found",
      });
    });
  }

  it("doesn't reveal the latest version in a conflict once a task turns private", async () => {
    const task = await add();
    await updateTask(db, owner, task.id, task.version, { visibility: "private", title: "Secret" });
    expect(await updateTask(db, other, task.id, task.version, { title: "Mine" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});

describe("shared tasks", () => {
  it.each(Object.entries(actions))("allows the owner and the other member: %s", async (_, act) => {
    for (const viewer of [owner, other]) {
      expect(await act(viewer, await add())).toMatchObject({ ok: true });
    }
  });

  it.each(Object.entries(actions))("refuses another household: %s", async (_, act) => {
    expect(await act(outsider, await add())).toEqual({ ok: false, reason: "not_found" });
  });

  it("lets only the owner change who can see it", async () => {
    const task = await add();
    expect(await updateTask(db, other, task.id, task.version, { visibility: "private" })).toEqual({
      ok: false,
      reason: "owner_only",
    });
    expect(await updateTask(db, owner, task.id, task.version, { visibility: "private" })).toMatchObject({
      ok: true,
      task: { visibility: "private" },
    });
  });

  it("lets the other member save a form that repeats the current visibility", async () => {
    const task = await add();
    const result = await updateTask(db, other, task.id, task.version, { title: "New", visibility: "shared" });
    expect(result).toMatchObject({ ok: true, task: { title: "New", ownerId: owner.userId } });
  });
});

describe("assigning", () => {
  it("refuses to make a task private until the other person is unassigned", async () => {
    const task = await add({ assigneeId: other.userId });
    expect(await updateTask(db, owner, task.id, task.version, { visibility: "private" })).toEqual({
      ok: false,
      reason: "must_be_shared",
    });
    // Undefined means "leave alone", so it must not count as unassigning.
    expect(
      await updateTask(db, owner, task.id, task.version, { visibility: "private", assigneeId: undefined }),
    ).toEqual({ ok: false, reason: "must_be_shared" });
    expect(
      await updateTask(db, owner, task.id, task.version, { visibility: "private", assigneeId: null }),
    ).toMatchObject({ ok: true });
  });

  it("refuses a private task for the other person, but allows one for yourself", async () => {
    const task = { title: "Gift", visibility: "private" } as const;
    expect(await createTask(db, owner, { ...task, assigneeId: other.userId })).toEqual({
      ok: false,
      reason: "must_be_shared",
    });
    expect(await createTask(db, owner, { ...task, assigneeId: owner.userId })).toMatchObject({ ok: true });
  });

  it("refuses anyone outside the household", async () => {
    const task = await add();
    const refusal = { ok: false, reason: "unknown_assignee" };
    expect(await updateTask(db, owner, task.id, task.version, { assigneeId: outsider.userId })).toEqual(refusal);
    expect(
      await createTask(db, owner, { title: "x", visibility: "shared", assigneeId: crypto.randomUUID() }),
    ).toEqual(refusal);
  });
});

describe("finished tasks for the calendar", () => {
  const january = { from: "2027-01-01", to: "2027-01-31" };
  const titles = async (viewer: Viewer, days = january) => {
    const found = await listFinishedTasks(db, viewer, days);
    if (!found.ok) throw new Error(found.reason);
    return found.tasks.map((task) => task.title);
  };

  it("has finished ones due on those days, however long ago, and nothing else", async () => {
    for (const [title, dueDate] of [["First", "2027-01-01"], ["Last", "2027-01-31"], ["After", "2027-02-01"]]) {
      const task = await add({ title, dueDate });
      await db.update(tasks).set({ completedAt: new Date("2020-01-01") }).where(eq(tasks.id, task.id));
    }
    await add({ title: "Open", dueDate: "2027-01-10" });
    const deleted = await add({ title: "Deleted", dueDate: "2027-01-10" });
    await setTaskCompleted(db, owner, deleted.id, true);
    await deleteTask(db, owner, deleted.id);
    expect(await titles(owner)).toEqual(["First", "Last"]);
    expect(await listTasks(db, owner)).toMatchObject([{ title: "Open" }]);
  });

  it("never shows the other person's private ones, or another household's", async () => {
    const secret = await add({ title: "Secret", visibility: "private", dueDate: "2027-01-10" });
    await setTaskCompleted(db, owner, secret.id, true);
    expect([await titles(owner), await titles(other), await titles(outsider)]).toEqual([["Secret"], [], []]);
  });

  it("refuses days that aren't real or are too many", async () => {
    for (const days of [{ from: "2027-01-01", to: "2028-01-01" }, { from: "2027-02-30", to: "2027-03-01" }]) {
      expect(await listFinishedTasks(db, owner, days)).toEqual({ ok: false, reason: "invalid" });
    }
  });
});

describe("a task for both people", () => {
  it("says both, to each of them, in lists and when opened", async () => {
    const task = await add({ assigneeId: "both" });
    expect(task.assigneeId).toBe("both");
    for (const viewer of [owner, other]) {
      expect(await listTasks(db, viewer)).toMatchObject([{ assigneeId: "both" }]);
      expect(await getTask(db, viewer, task.id)).toMatchObject({ ok: true, task: { assigneeId: "both" } });
    }
    expect(JSON.stringify(await listTasks(db, owner))).not.toContain("forBoth");
  });

  it("moves between both, one person and nobody, leaving nothing behind", async () => {
    const task = await add({ assigneeId: other.userId });
    const steps = [
      ["both", { assigneeId: null, forBoth: true }],
      [owner.userId, { assigneeId: owner.userId, forBoth: false }],
      ["both", { assigneeId: null, forBoth: true }],
      [null, { assigneeId: null, forBoth: false }],
    ] as const;
    for (const [i, [assigneeId, row]] of steps.entries()) {
      expect(await updateTask(db, owner, task.id, i + 1, { assigneeId })).toMatchObject({ ok: true, task: { assigneeId } });
      expect(await stored(task.id)).toMatchObject(row);
    }
  });

  it("stays for both when an edit doesn't mention it", async () => {
    const task = await add({ assigneeId: "both" });
    expect(await updateTask(db, other, task.id, 1, { title: "New", assigneeId: undefined })).toMatchObject({
      ok: true,
      task: { title: "New", assigneeId: "both" },
    });
  });

  it("can't be private", async () => {
    const refusal = { ok: false, reason: "must_be_shared" };
    expect(await createTask(db, owner, { title: "x", visibility: "private", assigneeId: "both" })).toEqual(refusal);
    const both = await add({ assigneeId: "both" });
    expect(await updateTask(db, owner, both.id, 1, { visibility: "private" })).toEqual(refusal);
    expect(await updateTask(db, owner, both.id, 1, { visibility: "private", assigneeId: null })).toMatchObject({ ok: true });
    const mine = await add({ visibility: "private" });
    expect(await updateTask(db, owner, mine.id, 1, { assigneeId: "both" })).toEqual(refusal);
  });

  it("is finished for both when either person finishes it", async () => {
    const task = await add({ assigneeId: "both" });
    await setTaskCompleted(db, other, task.id, true);
    expect(await getTask(db, owner, task.id)).toMatchObject({ task: { completedAt: expect.any(String) } });
  });
});

describe("the database enforces the rules by itself", () => {
  const insert = (values: Partial<typeof tasks.$inferInsert>) =>
    db.insert(tasks).values({
      householdId: owner.householdId,
      ownerId: owner.userId,
      visibility: "shared",
      title: "Direct",
      ...values,
    });
  const refusedBy = (constraint: string) => ({ cause: expect.objectContaining({ constraint }) });

  it("private and assigned to the other person", async () => {
    const refusal = refusedBy("tasks_assigned_to_other_is_shared");
    await expect(insert({ visibility: "private", assigneeId: other.userId })).rejects.toMatchObject(refusal);
    const task = await add({ assigneeId: other.userId });
    await expect(
      db.update(tasks).set({ visibility: "private" }).where(eq(tasks.id, task.id)),
    ).rejects.toMatchObject(refusal);
  });

  it("private and for both, or for both and one person", async () => {
    const refusal = refusedBy("tasks_for_both_is_shared");
    await expect(insert({ visibility: "private", forBoth: true })).rejects.toMatchObject(refusal);
    await expect(insert({ forBoth: true, assigneeId: owner.userId })).rejects.toMatchObject(refusal);
  });

  it("owner or assignee from another household", async () => {
    await expect(insert({ ownerId: outsider.userId })).rejects.toMatchObject(refusedBy("tasks_owner_in_household"));
    await expect(insert({ assigneeId: outsider.userId })).rejects.toMatchObject(
      refusedBy("tasks_assignee_in_household"),
    );
  });

  it("blank title", async () => {
    await expect(insert({ title: "  " })).rejects.toMatchObject(refusedBy("tasks_title_length"));
  });
});

describe("changes made at the same time", () => {
  it("refuses a stale edit and returns the latest version", async () => {
    const task = await add();
    const saved = await updateTask(db, other, task.id, task.version, { title: "Oat milk" });
    if (!saved.ok) throw new Error(saved.reason);
    expect(await updateTask(db, owner, task.id, task.version, { page: page("Two") })).toEqual({
      ok: false,
      reason: "conflict",
      latest: saved.task,
    });
    expect(await stored(task.id)).toMatchObject({ title: "Oat milk", blocks: [] });
  });

  it("completes a task even though someone just edited it", async () => {
    const task = await add();
    await updateTask(db, other, task.id, task.version, { title: "Oat milk" });
    expect(await setTaskCompleted(db, owner, task.id, true)).toMatchObject({
      ok: true,
      changed: true,
      task: { title: "Oat milk", completedAt: expect.any(String) },
    });
  });

  it("keeps the first completion when both people tick it", async () => {
    const task = await add();
    const first = await setTaskCompleted(db, owner, task.id, true);
    const second = await setTaskCompleted(db, other, task.id, true);
    if (!first.ok || !second.ok) throw new Error("refused");
    expect(second).toEqual({ ok: true, changed: false, task: first.task });
  });
});

describe("undo", () => {
  it("reverses a completion and a deletion", async () => {
    const task = await add();
    const done = await setTaskCompleted(db, owner, task.id, true);
    if (!done.ok) throw new Error(done.reason);
    expect(await undoTask(db, owner, task.id, "complete", done.task.version)).toMatchObject({
      ok: true,
      task: { completedAt: null },
    });
    const deleted = await deleteTask(db, owner, task.id);
    if (!deleted.ok) throw new Error(deleted.reason);
    expect(await titles(owner)).toEqual([]);
    expect(await undoTask(db, owner, task.id, "delete", deleted.task.version)).toMatchObject({ ok: true });
    expect(await titles(owner)).toEqual(["Buy milk"]);
  });

  it("is refused if the task has changed since", async () => {
    const task = await add();
    const done = await setTaskCompleted(db, owner, task.id, true);
    if (!done.ok) throw new Error(done.reason);
    await updateTask(db, other, task.id, done.task.version, { page: page("Got two") });
    expect(await undoTask(db, owner, task.id, "complete", done.task.version)).toMatchObject({
      ok: false,
      reason: "conflict",
      latest: { page: page("Got two") },
    });
  });

  it("treats a deleted task as gone for everything else", async () => {
    const task = await add();
    await deleteTask(db, owner, task.id);
    for (const act of Object.values(actions)) {
      expect(await act(owner, task)).toEqual({ ok: false, reason: "not_found" });
    }
  });
});

describe("input", () => {
  it("never accepts an owner or household from the caller", async () => {
    const sneaky = { title: "x", visibility: "shared", ownerId: other.userId } as NewTask;
    expect(await createTask(db, owner, sneaky)).toEqual({ ok: false, reason: "invalid" });
    const task = await add();
    const move = { householdId: outsider.householdId } as object;
    expect(await updateTask(db, owner, task.id, task.version, move)).toEqual({ ok: false, reason: "invalid" });
  });

  it("makes the caller choose who can see a new task", async () => {
    expect(await createTask(db, owner, { title: "x" } as NewTask)).toEqual({ ok: false, reason: "invalid" });
  });

  it.each([
    { title: "   " },
    { title: "x".repeat(201) },
    { title: "null\0character" },
    { notes: "x".repeat(100_001) },
    { notes: "null\0character" },
    { dueDate: "2027-02-30" },
    { dueDate: "tomorrow" },
    { dueDate: "0000-01-01" },
    { priority: "urgent" as "high" },
    { assigneeId: "not-an-id" },
  ])("refuses bad values cleanly (case %#)", async (bad) => {
    const task = await add();
    const invalid = { ok: false, reason: "invalid" };
    expect(await createTask(db, owner, { title: "x", visibility: "shared", ...bad })).toEqual(invalid);
    expect(await updateTask(db, owner, task.id, task.version, bad)).toEqual(invalid);
  });

  it("refuses the wrong types, since requests can contain anything", async () => {
    const task = await add();
    const invalid = { ok: false, reason: "invalid" };
    expect(await setTaskCompleted(db, owner, task.id, "yes" as unknown as boolean)).toEqual(invalid);
    expect(await undoTask(db, owner, task.id, "erase" as "delete", task.version)).toEqual(invalid);
    expect(await updateTask(db, owner, task.id, "1" as unknown as number, { title: "x" })).toEqual(invalid);
    expect(await updateTask(db, owner, task.id, task.version, null as unknown as object)).toEqual(invalid);
    expect(await createTask(db, owner, undefined as unknown as NewTask)).toEqual(invalid);
  });

  it("refuses a malformed task ID", async () => {
    expect(await deleteTask(db, owner, "1; drop table tasks")).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("the task's page", () => {
  it("is stored as its blocks, with their plain text, up to 100,000 characters", async () => {
    const blocks = page("# Shop\n\n- [ ] milk\n  - oat\n\n<b>not html</b> 🥛");
    const task = await add({ page: blocks });
    expect(await getTask(db, other, task.id)).toMatchObject({ ok: true, task: { page: blocks, pageFormat: 1, original: "" } });
    expect(await stored(task.id)).toMatchObject({ blocksText: "Shop\nmilk\noat\n<b>not html</b> 🥛", notes: "" });
    const long = page("x".repeat(100_000));
    expect(await updateTask(db, owner, task.id, task.version, { page: long })).toMatchObject({ ok: true, task: { page: long } });
    const longer = page("x".repeat(100_001));
    expect(await updateTask(db, owner, task.id, 2, { page: longer })).toEqual({ ok: false, reason: "page_too_long" });
  });

  it("refuses text, and blocks it doesn't know", async () => {
    const task = await add();
    const [block] = page("Milk");
    const unsafe = { ...block, content: [{ type: "link", href: "javascript:alert(1)", content: [] }] };
    for (const wrong of ["Milk", [{ ...block, type: "image" }], [unsafe], [block, block]]) {
      expect(await updateTask(db, owner, task.id, 1, { page: wrong as never })).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it("stays out of lists, which only say whether there is one", async () => {
    await add({ title: "with", page: page("A long page") });
    await add({ title: "without" });
    const list = await listTasks(db, owner);
    // By title, because tasks created in the same instant have no fixed order.
    const hasPage = Object.fromEntries(list.map((t) => [t.title, t.hasPage]));
    expect(hasPage).toEqual({ with: true, without: false });
    expect(JSON.stringify(list)).not.toContain("A long page");
  });
});

describe("listing", () => {
  it("sorts by date, then priority, with undated tasks last", async () => {
    await add({ title: "undated" });
    await add({ title: "later", dueDate: "2027-03-02" });
    await add({ title: "sooner", dueDate: "2027-03-01" });
    await add({ title: "sooner, important", dueDate: "2027-03-01", priority: "high" });
    expect(await titles(other)).toEqual(["sooner, important", "sooner", "later", "undated"]);
  });

  it("keeps the exact due date, and sends no internal details", async () => {
    await add({ dueDate: "2027-03-14" });
    const [task] = await listTasks(db, owner);
    expect(task.dueDate).toBe("2027-03-14");
    expect(task).not.toHaveProperty("householdId");
    expect(task).not.toHaveProperty("deletedAt");
  });

  it("drops tasks finished more than two days ago", async () => {
    const [recent, old] = [await add({ title: "recent" }), await add({ title: "old" })];
    await setTaskCompleted(db, owner, recent.id, true);
    await db
      .update(tasks)
      .set({ completedAt: new Date(Date.now() - 3 * 86_400_000) })
      .where(eq(tasks.id, old.id));
    expect(await titles(owner)).toEqual(["recent"]);
  });
});

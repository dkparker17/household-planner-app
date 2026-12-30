import { and, asc, eq, isNull } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays } from "@/lib/dates";
import { listActivity } from "@/server/data/activity";
import { decide, holdChanges } from "@/server/data/chat";
import { createDashboard } from "@/server/data/dashboards";
import { applyChange } from "@/server/data/held";
import { createNote } from "@/server/data/notes";
import { listLinks, setLinked } from "@/server/data/links";
import { createTag, deleteTag } from "@/server/data/tags";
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
  type TaskChanges,
} from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { chatConfirmations, chatMessages, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";
import { page } from "./helpers/page";

let db: Database;
let alex: Viewer;
let sam: Viewer;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [alex, sam] = await addHousehold(db, "Alex", "Sam");
});

const TODAY = new Date().toISOString().slice(0, 10);
const day = (n: number) => addDays(TODAY, n);
const weekly = { every: "week" as const };

async function ok<T extends { ok: boolean }>(run: Promise<T>): Promise<Extract<T, { ok: true }>> {
  const result = await run;
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result as Extract<T, { ok: true }>;
}
const add = async (input: Partial<NewTask> = {}, by = alex): Promise<Task> =>
  (await ok(createTask(db, by, { title: "Bins", visibility: "shared", dueDate: TODAY, repeats: weekly, ...input }))).task;
const edit = (task: Task, changes: TaskChanges, by = alex) => updateTask(db, by, task.id, task.version, changes);
const finish = (task: { id: string }, by = alex, today: unknown = TODAY) => ok(setTaskCompleted(db, by, task.id, true, undefined, today));
const reopen = (task: { id: string }, by = alex) => ok(setTaskCompleted(db, by, task.id, false));
const stored = async (id: string) => (await db.select().from(tasks).where(eq(tasks.id, id)))[0];
/** Every task in the household that isn't done or deleted, whoever may see it. */
const open = () =>
  db
    .select()
    .from(tasks)
    .where(and(eq(tasks.householdId, alex.householdId), isNull(tasks.deletedAt), isNull(tasks.completedAt)))
    .orderBy(asc(tasks.dueDate));

describe("the answer to finishing one", () => {
  it("says when the next one is due, only if this added it", async () => {
    const task = await add();
    expect((await finish(task)).next).toBe(day(7));
    expect(await finish(task)).not.toHaveProperty("next"); // It was done already.
    expect(await finish(await add({ repeats: null }))).not.toHaveProperty("next");
    expect(await finish(await add({ repeats: { ...weekly, until: day(3) } }))).not.toHaveProperty("next");
  });
});

describe("the rule", () => {
  it("is saved with the task, every one of something unless it says otherwise", async () => {
    const task = await add();
    expect(task.repeats).toEqual({ every: "week", interval: 1, until: null });
    const [listed] = await listTasks(db, sam);
    expect(listed.repeats).toEqual(task.repeats);
    expect(listed).not.toHaveProperty("repeatInterval");
    expect((await add({ repeats: { every: "month", interval: 3, until: day(400) } })).repeats).toEqual({ every: "month", interval: 3, until: day(400) });
    expect((await add({ repeats: undefined })).repeats).toBeNull();
  });

  it("needs a due date, and a last date that isn't before it", async () => {
    const make = (input: Partial<NewTask>) => createTask(db, alex, { title: "Bins", visibility: "shared", repeats: weekly, ...input });
    expect(await make({})).toEqual({ ok: false, reason: "needs_due_date" });
    expect(await make({ dueDate: TODAY, repeats: { every: "day", until: day(-1) } })).toEqual({ ok: false, reason: "ends_before_start" });
    const task = await add({ repeats: { every: "day", until: day(5) } });
    expect(await edit(task, { dueDate: null })).toEqual({ ok: false, reason: "needs_due_date" });
    expect(await edit(task, { dueDate: day(6) })).toEqual({ ok: false, reason: "ends_before_start" });
    expect(await edit(task, { dueDate: null, repeats: null })).toMatchObject({ ok: true, task: { repeats: null, dueDate: null } });
  });

  it.each([{ every: "hour" }, { every: "week", interval: 0 }, { every: "week", interval: 1.5 }, { every: "week", interval: 100 }, { every: "week", day: 31 }])(
    "refuses %j",
    async (repeats) => {
      const input = { title: "Bins", visibility: "shared", dueDate: TODAY, repeats } as unknown as NewTask;
      expect(await createTask(db, alex, input)).toEqual({ ok: false, reason: "invalid" });
    },
  );

  it("is also checked by the database", async () => {
    const task = await add({ repeats: { every: "month" } });
    for (const broken of [{ dueDate: null }, { repeatInterval: null }, { repeatInterval: 0 }, { repeatDay: null }, { repeats: null }, { repeatUntil: day(-1) }]) {
      await expect(db.update(tasks).set(broken).where(eq(tasks.id, task.id))).rejects.toThrow();
    }
  });

  it("remembers the original day until the date or pattern changes", async () => {
    const task = await add({ dueDate: "2027-01-31", repeats: { every: "month" } });
    await db.update(tasks).set({ dueDate: "2027-02-28" }).where(eq(tasks.id, task.id));
    const renamed = await ok(edit(task, { title: "Rent", dueDate: "2027-02-28", repeats: { every: "month", interval: 2 } }));
    expect((await stored(task.id)).repeatDay).toBe(31);
    const moved = await ok(edit(renamed.task, { dueDate: "2027-03-05" }));
    expect((await stored(task.id)).repeatDay).toBe(5);
    await ok(edit(moved.task, { repeats: weekly }));
    expect((await stored(task.id)).repeatDay).toBeNull();
  });
});

describe("finishing one", () => {
  it("keeps it as done and creates the next", async () => {
    const task = await add();
    expect(await finish(task)).toMatchObject({ changed: true, task: { id: task.id, dueDate: TODAY } });
    expect((await stored(task.id)).completedAt).not.toBeNull();
    const [next, ...others] = await open();
    expect(others).toEqual([]);
    expect(next).toMatchObject({ title: "Bins", dueDate: day(7), repeats: "week", version: 1 });
  });

  it("creates nothing for a task that happens once", async () => {
    await finish(await add({ repeats: null }));
    expect(await open()).toEqual([]);
  });

  it.each([
    ["early", 3, 10],
    ["late", -3, 4],
    ["very late", -30, 5],
    ["a whole week late", -7, 7],
  ])("gives a date after both the due date and today when done %s", async (_, due, next) => {
    await finish(await add({ dueDate: day(due) }));
    expect((await open()).map((task) => task.dueDate)).toEqual([day(next)]);
  });

  it("goes by the date on the person's device", async () => {
    await finish(await add({ repeats: { every: "day" } }), alex, day(1));
    expect((await open())[0].dueDate).toBe(day(2));
  });

  it.each([[undefined], ["2099-01-01"], ["yesterday"], [{}], [day(-2)]])("still works when the device sends %j as the date", async (today) => {
    await finish(await add({ dueDate: day(-1), repeats: { every: "day" } }), alex, today);
    expect((await open())[0].dueDate).toBe(day(1));
  });

  it("goes from January 31 to February 28 and then March 31", async () => {
    let task: { id: string } = await add({ dueDate: "2027-01-31", repeats: { every: "month" } });
    const dates: (string | null)[] = [];
    for (let i = 0; i < 3; i += 1) {
      await finish(task);
      [task] = await open();
      dates.push((await stored(task.id)).dueDate);
    }
    expect(dates).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  it("stops after its last date", async () => {
    await finish(await add({ repeats: { every: "week", until: day(7) } }));
    const [last] = await open();
    expect(last.dueDate).toBe(day(7));
    await finish(last);
    expect(await open()).toEqual([]);
  });

  it("carries everything over, with checkboxes empty", async () => {
    const place = (await ok(createDashboard(db, alex, { title: "Home", visibility: "shared", icon: "home" }))).dashboard;
    const tag = (await ok(createTag(db, alex, { name: "chores", color: "green" }))).tag;
    const notes = page("- [x] Paper\n  - [x] Boxes\n- [ ] Glass\n\nOut by **7**");
    const task = await add({ page: notes, tagIds: [tag.id], dashboardId: place.id, priority: "high", assigneeId: "both" });
    await finish(task, sam);
    const next = (await ok(getTask(db, alex, (await open())[0].id))).task;
    expect(next).toEqual({ ...task, id: next.id, dueDate: day(7), page: next.page });
    expect(JSON.stringify(next.page)).toBe(JSON.stringify(task.page).replaceAll('"checked":true', '"checked":false'));
    expect(JSON.stringify(next.page)).toContain("Boxes");
    // The finished one keeps its ticks.
    expect((await ok(getTask(db, alex, task.id))).task.page).toEqual(task.page);
  });

  it("belongs to the same owner, whoever finished it", async () => {
    await finish(await add(), sam);
    const [next] = await listTasks(db, sam).then((list) => list.filter((task) => !task.completedAt));
    expect(next.ownerId).toBe(alex.userId);
    expect(await updateTask(db, sam, next.id, 1, { visibility: "private" })).toEqual({ ok: false, reason: "owner_only" });
  });

  it("stays private, and the activity log says nothing to the other person", async () => {
    await finish(await add({ visibility: "private" }));
    expect((await open())[0].visibility).toBe("private");
    expect(await listTasks(db, sam)).toEqual([]);
    expect(await listActivity(db, sam)).toEqual([]);
  });

  it("copes with a tag that is gone", async () => {
    const tag = (await ok(createTag(db, alex, { name: "chores", color: "green" }))).tag;
    const task = await add({ tagIds: [tag.id] });
    await ok(deleteTag(db, alex, tag.id));
    await finish(task);
    expect((await listTasks(db, alex)).find((each) => !each.completedAt)?.tagIds).toEqual([]);
  });

  it("creates one, even if both people finish it", async () => {
    const task = await add();
    await finish(task);
    expect(await finish(task, sam)).toMatchObject({ changed: false });
    expect(await open()).toHaveLength(1);
  });
});

describe("links", () => {
  const note = async (title: string, visibility: "private" | "shared") =>
    ({ type: "note" as const, id: (await ok(createNote(db, alex, { title, visibility }))).note.id });
  const titles = async (id: string, by: Viewer) => (await ok(listLinks(db, by, { type: "task", id }))).links.map((link) => link.title).sort();

  it("come along, also ones the person finishing it can't see, and without telling them", async () => {
    const task = await add();
    const ref = { type: "task" as const, id: task.id };
    const gone = await note("Unlinked", "shared");
    await ok(setLinked(db, alex, ref, await note("Shared note", "shared"), true));
    await ok(setLinked(db, alex, ref, await note("Secret", "private"), true));
    await ok(setLinked(db, alex, ref, gone, true));
    await ok(setLinked(db, alex, ref, gone, false));
    await finish(task, sam);
    const [next] = await open();
    expect(await titles(next.id, alex)).toEqual(["Secret", "Shared note"]);
    expect(await titles(next.id, sam)).toEqual(["Shared note"]);
    expect(JSON.stringify(await listActivity(db, sam))).not.toContain("Secret");
  });
});

describe("opening one again", () => {
  it("removes the next one, and finishing it again brings one back", async () => {
    const task = await add();
    await finish(task);
    const [first] = await open();
    await reopen(task, sam);
    expect((await open()).map((each) => each.id)).toEqual([task.id]);
    await finish(task);
    const [second, ...others] = await open();
    expect(others).toEqual([]);
    expect(second.id).not.toBe(first.id);
    expect(second.dueDate).toBe(day(7));
  });

  it("does the same with Undo", async () => {
    const done = await finish(await add());
    await ok(undoTask(db, alex, done.task.id, "complete", done.task.version));
    expect((await open()).map((each) => each.id)).toEqual([done.task.id]);
  });

  const touches: Record<string, (next: Task) => Promise<unknown>> = {
    edited: (next) => ok(edit(next, { title: "Bins and glass" })),
    "made private": (next) => ok(edit(next, { visibility: "private" })),
    linked: async (next) => {
      const other = await add({ title: "Other", repeats: null, dueDate: null });
      return ok(setLinked(db, alex, { type: "task", id: next.id }, { type: "task", id: other.id }, true));
    },
  };
  it.each(Object.entries(touches))("keeps the next one if it was %s, and never makes a second", async (_, touch) => {
    const task = await add();
    await finish(task);
    const [{ id }] = await open();
    await touch((await ok(getTask(db, alex, id))).task);
    await reopen(task, sam);
    expect((await stored(id)).deletedAt).toBeNull();
    const before = (await open()).length;
    await finish(task, sam);
    expect(await open()).toHaveLength(before - 1);
  });

  it("keeps the next one if it is done already", async () => {
    const task = await add();
    await finish(task);
    const [next] = await open();
    await finish(next);
    await reopen(task);
    expect((await stored(next.id)).completedAt).not.toBeNull();
  });

  it("keeps the next one if one of its copied links was removed", async () => {
    const task = await add();
    const other = await add({ title: "Other", repeats: null });
    const link = (id: string, linked: boolean) => ok(setLinked(db, alex, { type: "task", id }, { type: "task", id: other.id }, linked));
    await link(task.id, true);
    await finish(task);
    const next = (await open()).find((each) => each.title === "Bins")!;
    await link(next.id, false);
    await reopen(task);
    expect((await stored(next.id)).deletedAt).toBeNull();
  });

  it("removes it with its copied links when nobody touched them", async () => {
    const task = await add();
    const other = await add({ title: "Other", repeats: null });
    await ok(setLinked(db, alex, { type: "task", id: task.id }, { type: "task", id: other.id }, true));
    await finish(task);
    await reopen(task);
    expect((await open()).map((each) => each.id).sort()).toEqual([task.id, other.id].sort());
  });
});

it("ends when the open one is deleted", async () => {
  await finish(await add());
  const [next] = await open();
  await ok(deleteTask(db, alex, next.id));
  expect(await open()).toEqual([]);
});

describe("finished by Claude", () => {
  it("creates the next one, and one Undo reverses both", async () => {
    const task = await add();
    const batchId = crypto.randomUUID();
    const change = { type: "task", action: "complete", id: task.id, completed: true } as const;
    await applyChange(db, alex, change, { source: "claude", batchId }, { rehearse: true, today: TODAY });
    expect((await open()).map((each) => each.id)).toEqual([task.id]);

    await ok(applyChange(db, alex, change, { source: "claude", batchId }, { today: TODAY }));
    expect((await open()).map((each) => each.dueDate)).toEqual([day(7)]);
    expect(await undoBatch(db, alex, batchId)).toMatchObject({ ok: true, skipped: [] });
    expect((await open()).map((each) => each.id)).toEqual([task.id]);
    await finish(task);
    expect(await open()).toHaveLength(1);
  });

  it("uses the date on the device that approves it", async () => {
    const task = await add({ repeats: { every: "day" } });
    const { userId, householdId } = alex;
    const [asked] = await db.insert(chatMessages).values({ userId, householdId, role: "user", content: "Bins", status: "done" }).returning();
    await holdChanges(db, alex, asked.id, [{ type: "task", action: "complete", id: task.id, completed: true }]);
    const [card] = await db.select().from(chatConfirmations).where(eq(chatConfirmations.messageId, asked.id));
    expect(await decide(db, alex, card.id, true, day(1))).toEqual({ ok: true, status: "approved", refused: [] });
    expect((await open()).map((each) => each.dueDate)).toEqual([day(2)]);
  });
});

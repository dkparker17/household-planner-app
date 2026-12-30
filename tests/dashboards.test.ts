import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listActivity } from "@/server/data/activity";
import {
  createDashboard,
  deleteDashboard,
  getDashboard,
  listContents,
  listDashboards,
  pinDashboard,
  restoreDashboard,
  updateDashboard,
  type DashboardChanges,
  type NewDashboard,
} from "@/server/data/dashboards";
import { createEvent, getEvent, listEvents, updateEvent } from "@/server/data/events";
import { exportItem } from "@/server/data/export";
import { listLinks, setLinked } from "@/server/data/links";
import { createTag } from "@/server/data/tags";
import { createTask, deleteTask, getTask, listTasks, setTaskCompleted, undoTask, updateTask, type NewTask } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, dashboards, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";
import { page } from "./helpers/page";

let db: Database;
let alex: Viewer;
let sam: Viewer;
let stranger: Viewer;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [alex, sam] = await addHousehold(db, "Alex Example", "Sam Example");
  [stranger] = await addHousehold(db, "Lee");
});

const claude = () => ({ source: "claude" as const, batchId: crypto.randomUUID() });

async function add(title: string, input: Partial<NewDashboard> = {}, viewer = alex) {
  const made = await createDashboard(db, viewer, { title, visibility: "shared", ...input });
  if (!made.ok) throw new Error(made.reason);
  return made.dashboard;
}
async function addTask(title: string, input: Partial<NewTask> = {}, viewer = alex) {
  const made = await createTask(db, viewer, { title, visibility: "shared", ...input });
  if (!made.ok) throw new Error(made.reason);
  return made.task;
}
const allDay = { allDay: true, startDate: "2027-01-14", endDate: "2027-01-14" } as const;
async function change(id: string, changes: DashboardChanges, viewer = alex, options = {}) {
  const now = await getDashboard(db, viewer, id);
  return updateDashboard(db, viewer, id, now.ok ? now.dashboard.version : 1, changes, undefined, options);
}
const parentOf = async (id: string, viewer = alex) => {
  const found = await getDashboard(db, viewer, id);
  return found.ok ? found.dashboard.parentId : found.reason;
};
const homeOf = async (id: string, viewer = alex) => {
  const found = await getTask(db, viewer, id);
  return found.ok ? found.task.dashboardId : found.reason;
};
const names = async (id: string, viewer = alex, inside = false) => {
  const found = await listContents(db, viewer, id, { inside });
  return found.ok ? [...found.tasks, ...found.events, ...found.dashboards].map((item) => item.title).sort() : found.reason;
};

describe("a dashboard", () => {
  it("keeps its name, icon, goal, tags and page, and shows them to both people", async () => {
    const tag = await createTag(db, alex, { name: "Study", color: "blue" });
    const tagIds = tag.ok ? [tag.tag.id] : [];
    const made = await add("Exam", { icon: "book", goal: "Pass in June", tagIds, page: page("# Plan") });
    expect(made).toMatchObject({ title: "Exam", icon: "book", goal: "Pass in June", tagIds, parentId: null, version: 1 });
    expect(await getDashboard(db, sam, made.id)).toEqual({ ok: true, dashboard: made });
    expect(await updateDashboard(db, sam, made.id, 1, { goal: "Pass" })).toMatchObject({ ok: true, dashboard: { goal: "Pass", version: 2 } });
    expect(await updateDashboard(db, alex, made.id, 1, { goal: "x" })).toMatchObject({ reason: "conflict", latest: { goal: "Pass" } });
  });

  it("refuses what isn't valid, and who isn't allowed", async () => {
    for (const bad of [{ title: " " }, { icon: "rocket" }, { goal: "x".repeat(501) }, { ownerId: sam.userId }, { parentId: "x" }]) {
      expect(await createDashboard(db, alex, { title: "A", visibility: "shared", ...bad } as NewDashboard)).toEqual({ ok: false, reason: "invalid" });
    }
    const [mine, ours] = [await add("Mine", { visibility: "private" }), await add("Ours")];
    for (const viewer of [sam, stranger]) {
      expect(await getDashboard(db, viewer, mine.id)).toEqual({ ok: false, reason: "not_found" });
      expect(await updateDashboard(db, viewer, mine.id, 1, { title: "x" })).toEqual({ ok: false, reason: "not_found" });
      expect(await deleteDashboard(db, viewer, mine.id)).toEqual({ ok: false, reason: "not_found" });
      expect(await names(mine.id, viewer)).toBe("not_found");
    }
    expect(await updateDashboard(db, sam, ours.id, 1, { visibility: "private" })).toEqual({ ok: false, reason: "owner_only" });
    expect(await listDashboards(db, stranger)).toEqual([]);
  });

  it("can be linked, exported and seen in the activity list", async () => {
    const made = await add("Exam", { icon: "book", goal: "Pass", page: page("Text") });
    const task = await addTask("Read");
    await setLinked(db, alex, { type: "dashboard", id: made.id }, { type: "task", id: task.id }, true);
    expect(await listLinks(db, sam, { type: "task", id: task.id })).toMatchObject({ links: [{ type: "dashboard", title: "Exam", icon: "book" }] });
    const file = await exportItem(db, sam, { type: "dashboard", id: made.id });
    expect(file.ok && file.file.text).toMatch(/# Exam[\s\S]*Goal:\*\* Pass[\s\S]*Read[\s\S]*Text/);
    expect((await listActivity(db, sam)).map((entry) => entry.title)).toEqual(expect.arrayContaining(["Exam"]));
    await change(made.id, { visibility: "private" });
    expect(await listLinks(db, sam, { type: "task", id: task.id })).toMatchObject({ links: [] });
    expect(JSON.stringify(await listActivity(db, sam))).not.toContain("Exam");
  });
});

describe("what is in a dashboard", () => {
  it("lists tasks, events and dashboards, and what is deeper only when asked", async () => {
    const goal = await add("Goal");
    const plan = await add("Study plan", { parentId: goal.id });
    await addTask("Book exam", { dashboardId: goal.id });
    await addTask("Chapter 1", { dashboardId: plan.id });
    await addTask("Elsewhere");
    await createEvent(db, alex, { title: "Exam", visibility: "shared", person: "both", when: allDay, dashboardId: goal.id });
    const weekly = { title: "Class", visibility: "shared", person: "both", when: allDay, repeats: { every: "week", until: null }, dashboardId: plan.id } as const;
    await createEvent(db, alex, weekly);
    expect(await names(goal.id, sam)).toEqual(["Book exam", "Exam", "Study plan"]);
    expect(await names(goal.id, sam, true)).toEqual(["Book exam", "Chapter 1", "Class", "Exam", "Study plan"]);
    const listed = await listEvents(db, sam, { from: "2027-01-14", to: "2027-01-28" });
    expect(listed.ok && listed.events.filter((event) => event.title === "Class").map((event) => event.dashboardId)).toEqual([plan.id, plan.id, plan.id]);
  });

  it("counts done tasks, with and without the dashboards inside", async () => {
    const goal = await add("Goal");
    const plan = await add("Plan", { parentId: goal.id });
    const deep = await add("Week 1", { parentId: plan.id });
    const done = await addTask("a", { dashboardId: goal.id });
    await setTaskCompleted(db, alex, done.id, true);
    await addTask("b", { dashboardId: plan.id });
    const deepDone = await addTask("c", { dashboardId: deep.id });
    await setTaskCompleted(db, alex, deepDone.id, true);
    const gone = await addTask("d", { dashboardId: deep.id });
    await deleteTask(db, alex, gone.id);
    const list = await listDashboards(db, sam);
    const progress = Object.fromEntries(list.map((each) => [each.title, each.progress]));
    expect(progress).toEqual({
      Goal: { own: { done: 1, total: 1 }, all: { done: 2, total: 3 } },
      Plan: { own: { done: 0, total: 1 }, all: { done: 1, total: 2 } },
      "Week 1": { own: { done: 1, total: 1 }, all: { done: 1, total: 1 } },
    });
  });

  it("moves a task or event in and out, and refuses a dashboard that isn't there", async () => {
    const [one, other] = [await add("One"), await add("Two")];
    const secret = await add("Secret", { visibility: "private" });
    const far = await add("Far", {}, stranger);
    const task = await addTask("T", { dashboardId: one.id });
    expect(await updateTask(db, sam, task.id, 1, { dashboardId: other.id })).toMatchObject({ ok: true, task: { dashboardId: other.id } });
    expect(await updateTask(db, sam, task.id, 2, { dashboardId: null })).toMatchObject({ ok: true, task: { dashboardId: null } });
    const refused = await Promise.all(
      [secret.id, far.id, crypto.randomUUID()].map((dashboardId) => createTask(db, sam, { title: "x", visibility: "shared", dashboardId })),
    );
    expect(refused).toEqual(Array(3).fill({ ok: false, reason: "unknown_dashboard" })); // The same for hidden and missing.
    await deleteDashboard(db, alex, other.id);
    expect(await updateTask(db, sam, task.id, 3, { dashboardId: other.id })).toEqual({ ok: false, reason: "unknown_dashboard" });
  });

  it("is the same for every date of a repeating event", async () => {
    const plan = await add("Plan");
    const made = await createEvent(db, alex, { title: "Class", visibility: "shared", person: "both", when: allDay, repeats: { every: "week", until: null } });
    if (!made.ok) throw new Error(made.reason);
    const { id } = made.event;
    const one = { scope: "one", date: "2027-01-21" } as const;
    expect(await updateEvent(db, alex, id, 1, { dashboardId: plan.id }, undefined, one)).toEqual({ ok: false, reason: "all_dates_only" });
    expect(await updateEvent(db, alex, id, 1, { dashboardId: plan.id }, undefined, { scope: "all" })).toMatchObject({ ok: true });
    expect(await updateEvent(db, alex, id, 2, { title: "Moved" }, undefined, one)).toMatchObject({ event: { dashboardId: plan.id } });
    expect(await getEvent(db, sam, id, "2027-01-21")).toMatchObject({ event: { title: "Moved", dashboardId: plan.id } });
  });
});

describe("private and shared", () => {
  it("shows a private task in a shared dashboard only to its owner, with no sign of it in the numbers", async () => {
    const ours = await add("Ours");
    await addTask("Party", { dashboardId: ours.id });
    const gift = await addTask("Gift", { visibility: "private", dashboardId: ours.id }, sam);
    expect(await names(ours.id, sam)).toEqual(["Gift", "Party"]);
    expect(await names(ours.id, alex)).toEqual(["Party"]);
    expect((await listDashboards(db, alex))[0].progress.all.total).toBe(1);
    expect((await listDashboards(db, sam))[0].progress.all.total).toBe(2);
    // Adding it changed nothing the other person can see.
    expect(await getDashboard(db, alex, ours.id)).toMatchObject({ dashboard: { version: 1, updatedAt: ours.updatedAt } });
    expect(await homeOf(gift.id, sam)).toBe(ours.id);
  });

  it("refuses a shared item in a private dashboard, in the app and in Postgres itself", async () => {
    const mine = await add("Mine", { visibility: "private" });
    const refusal = { ok: false, reason: "private_dashboard" };
    expect(await createTask(db, alex, { title: "x", visibility: "shared", dashboardId: mine.id })).toEqual(refusal);
    expect(await createDashboard(db, alex, { title: "x", visibility: "shared", parentId: mine.id })).toEqual(refusal);
    const event = { title: "x", visibility: "shared", person: "both", when: allDay, dashboardId: mine.id } as const;
    expect(await createEvent(db, alex, event)).toEqual(refusal);
    const task = await addTask("T");
    await expect(db.update(tasks).set({ dashboardId: mine.id }).where(eq(tasks.id, task.id))).rejects.toThrow();
    const plan = await add("Plan");
    await expect(db.update(dashboards).set({ parentId: mine.id }).where(eq(dashboards.id, plan.id))).rejects.toThrow();
  });

  it("shares an item only once it is taken out of its private dashboard", async () => {
    const mine = await add("Mine", { visibility: "private" });
    const task = await addTask("T", { visibility: "private", dashboardId: mine.id });
    expect(await updateTask(db, alex, task.id, 1, { visibility: "shared" })).toEqual({ ok: false, reason: "private_dashboard" });
    expect(await updateTask(db, alex, task.id, 1, { visibility: "shared", dashboardId: null })).toMatchObject({ ok: true });
    expect(await homeOf(task.id, sam)).toBeNull();
    expect(await names(mine.id)).toEqual([]);
    const sub = await add("Sub", { visibility: "private", parentId: mine.id });
    expect(await change(sub.id, { visibility: "shared" })).toEqual({ ok: false, reason: "private_dashboard" });
    expect(await change(sub.id, { visibility: "shared", parentId: null })).toMatchObject({ ok: true });
  });

  it("warns before making a dashboard private, then takes out only what is shared", async () => {
    const plan = await add("Plan");
    const shared = await addTask("Shared", { dashboardId: plan.id }, sam);
    const own = await addTask("Own", { visibility: "private", dashboardId: plan.id });
    const theirs = await addTask("Theirs", { visibility: "private", dashboardId: plan.id }, sam);
    const sub = await add("Sub", { parentId: plan.id }, sam);
    // The other person's private task isn't in the number, or it would give it away.
    expect(await change(plan.id, { visibility: "private" })).toEqual({ ok: false, reason: "takes_out_shared", count: 2 });
    expect(await homeOf(shared.id)).toBe(plan.id);
    expect(await change(plan.id, { visibility: "private" }, alex, { takeOut: true })).toMatchObject({ ok: true });
    expect(await names(plan.id)).toEqual(["Own"]);
    expect([await homeOf(shared.id, sam), await parentOf(sub.id, sam)]).toEqual([null, null]);
    expect(await homeOf(own.id)).toBe(plan.id);
    // Theirs only stops showing in it, unchanged and unlogged.
    expect(await getTask(db, sam, theirs.id)).toMatchObject({ task: { dashboardId: null, version: 1 } });
    expect(JSON.stringify([await listTasks(db, sam), await listDashboards(db, sam)])).not.toContain(plan.id);
    // It is still in there if the dashboard is shared again. The ones taken out are not.
    await change(plan.id, { visibility: "shared" });
    expect(await names(plan.id, sam)).toEqual(["Theirs"]);
  });

  it("lets go of a dashboard that was hidden, without naming it, when its item is shared", async () => {
    const plan = await add("Plan");
    const theirs = await addTask("Theirs", { visibility: "private", dashboardId: plan.id }, sam);
    await change(plan.id, { visibility: "private" });
    expect(await updateTask(db, sam, theirs.id, 1, { visibility: "shared" })).toMatchObject({ ok: true, task: { dashboardId: null } });
    expect(await names(plan.id)).toEqual([]);
  });

  it("brings back a deleted shared task after its dashboard turned private", async () => {
    const plan = await add("Plan");
    const task = await addTask("T", { dashboardId: plan.id });
    await deleteTask(db, sam, task.id);
    expect(await change(plan.id, { visibility: "private" })).toMatchObject({ ok: true });
    expect(await undoTask(db, sam, task.id, "delete", 2)).toMatchObject({ ok: true, task: { dashboardId: null } });
  });
});

describe("dashboards inside dashboards", () => {
  it("refuses a loop of any length", async () => {
    const a = await add("A");
    const b = await add("B", { parentId: a.id });
    const c = await add("C", { parentId: b.id });
    for (const parentId of [a.id, b.id, c.id]) {
      expect(await change(a.id, { parentId })).toEqual({ ok: false, reason: "inside_itself" });
    }
    expect(await change(c.id, { parentId: a.id })).toMatchObject({ ok: true });
    expect(await change(b.id, { parentId: c.id })).toMatchObject({ ok: true });
    expect(await change(a.id, { parentId: c.id })).toEqual({ ok: false, reason: "inside_itself" });
  });

  it("refuses a loop through a deleted dashboard, which could come back", async () => {
    const a = await add("A");
    const b = await add("B", { parentId: a.id });
    const c = await add("C", { parentId: b.id });
    await deleteDashboard(db, alex, b.id);
    expect(await change(a.id, { parentId: c.id })).toEqual({ ok: false, reason: "inside_itself" });
  });

  it("moves them up when the one between is deleted, and back on undo, except any moved since", async () => {
    const top = await add("Top");
    const middle = await add("Middle", { parentId: top.id });
    const [stays, moves] = [await add("Stays", { parentId: middle.id }), await add("Moves", { parentId: middle.id })];
    const hidden = await add("Hidden", { visibility: "private", parentId: middle.id }, sam);
    const task = await addTask("T", { dashboardId: middle.id });
    const gone = await deleteDashboard(db, alex, middle.id);
    expect([await parentOf(stays.id), await parentOf(hidden.id, sam), await homeOf(task.id)]).toEqual([top.id, top.id, null]);
    expect(await names(top.id)).toEqual(["Moves", "Stays"]);
    expect(await change(moves.id, { parentId: null })).toMatchObject({ ok: true });
    expect(await restoreDashboard(db, alex, middle.id, gone.ok ? gone.dashboard.version : 0)).toMatchObject({ ok: true });
    expect([await parentOf(stays.id), await parentOf(hidden.id, sam), await parentOf(moves.id), await homeOf(task.id)]).toEqual([
      middle.id,
      middle.id,
      null,
      middle.id,
    ]);
    // Nothing in it was changed, so nobody's open copy is out of date.
    expect(await getDashboard(db, alex, stays.id)).toMatchObject({ dashboard: { version: 1 } });
  });

  it("moves them to the top level if every one above is deleted or hidden", async () => {
    const top = await add("Top");
    const middle = await add("Middle", { parentId: top.id });
    const theirs = await add("Theirs", { visibility: "private", parentId: middle.id }, sam);
    await deleteDashboard(db, alex, middle.id);
    await change(top.id, { visibility: "private" }, alex, { takeOut: true });
    expect(await parentOf(theirs.id, sam)).toBeNull();
  });
});

describe("undoing a chat message", () => {
  it("puts back a dashboard made private, with what it took out", async () => {
    const plan = await add("Plan");
    const [task, sub] = [await addTask("T", { dashboardId: plan.id }), await add("Sub", { parentId: plan.id })];
    const origin = claude();
    await updateDashboard(db, alex, plan.id, 1, { visibility: "private" }, origin, { takeOut: true });
    expect(await undoBatch(db, alex, origin.batchId)).toMatchObject({ ok: true, skipped: [] });
    expect([await homeOf(task.id, sam), await parentOf(sub.id, sam)]).toEqual([plan.id, plan.id]);
    // A second press changes nothing.
    expect(await undoBatch(db, alex, origin.batchId)).toMatchObject({ ok: true, skipped: [] });
    expect(await getTask(db, alex, task.id)).toMatchObject({ task: { version: 3, dashboardId: plan.id } });
  });

  it("makes a shared dashboard private again, and takes out what was added since", async () => {
    const plan = await add("Plan", { visibility: "private" });
    const own = await addTask("Own", { visibility: "private", dashboardId: plan.id });
    const origin = claude();
    await updateDashboard(db, alex, plan.id, 1, { visibility: "shared" }, origin);
    const task = await addTask("Since", { dashboardId: plan.id }, sam);
    const inBatch = await createTask(db, alex, { title: "Batch", visibility: "shared", dashboardId: plan.id }, origin);
    expect(await undoBatch(db, alex, origin.batchId)).toMatchObject({ ok: true, skipped: [] });
    expect([await parentOf(plan.id, sam), await homeOf(task.id, sam), await homeOf(own.id)]).toEqual(["not_found", null, plan.id]);
    expect(inBatch.ok && (await homeOf(inBatch.task.id))).toBe("not_found");
  });

  it("doesn't put an item back where it can't be any more", async () => {
    const [one, two] = [await add("One"), await add("Two")];
    const task = await addTask("T", { dashboardId: one.id });
    const origin = claude();
    await updateTask(db, alex, task.id, 1, { dashboardId: null }, origin);
    await updateDashboard(db, alex, two.id, 1, { parentId: one.id }, claude());
    const moved = claude();
    await updateDashboard(db, alex, two.id, 2, { parentId: null }, moved);
    await change(one.id, { parentId: two.id });
    // Undoing would make a loop, so it stays at the top.
    expect(await undoBatch(db, alex, moved.batchId)).toMatchObject({ ok: true });
    expect(await parentOf(two.id)).toBeNull();
    await change(one.id, { visibility: "private" });
    expect(await undoBatch(db, alex, origin.batchId)).toMatchObject({ ok: true });
    expect(await homeOf(task.id)).toBeNull();
  });

  it("removes everything it made", async () => {
    const origin = claude();
    const plan = await createDashboard(db, alex, { title: "Plan", visibility: "shared" }, origin);
    if (!plan.ok) throw new Error(plan.reason);
    await createDashboard(db, alex, { title: "Sub", visibility: "shared", parentId: plan.dashboard.id }, origin);
    await createTask(db, alex, { title: "T", visibility: "shared", dashboardId: plan.dashboard.id }, origin);
    expect(await undoBatch(db, alex, origin.batchId)).toMatchObject({ ok: true, skipped: [] });
    expect([await listDashboards(db, alex), await listTasks(db, alex)]).toEqual([[], []]);
  });
});

it("logs moves without telling the other person about private ones", async () => {
  const mine = await add("Mine", { visibility: "private" });
  const task = await addTask("T", { visibility: "private" });
  await updateTask(db, alex, task.id, 1, { dashboardId: mine.id });
  await updateTask(db, alex, task.id, 2, { visibility: "shared", dashboardId: null });
  const [entry] = await listActivity(db, alex);
  expect(entry.changed).toEqual(["dashboardId", "visibility"]);
  expect(await listActivity(db, sam)).toEqual([]);
  expect(await db.select().from(activityLog).where(eq(activityLog.itemId, task.id))).toHaveLength(3);
});

describe("pins", () => {
  const pinned = async (viewer: Viewer) =>
    (await listDashboards(db, viewer)).filter((each) => each.pinned).map((each) => each.title);

  it("belong to one person, and leave the dashboard as it was", async () => {
    const { id, version } = await add("Trip");
    expect(await pinDashboard(db, sam, id, true)).toEqual({ ok: true });
    expect(await pinDashboard(db, sam, id, true)).toEqual({ ok: true }); // Twice changes nothing.
    expect([await pinned(sam), await pinned(alex)]).toEqual([["Trip"], []]);
    expect(await getDashboard(db, alex, id)).toMatchObject({ dashboard: { version } });
    expect(JSON.stringify(await listActivity(db, alex))).not.toMatch(/pin/i);

    // Someone else taking off a pin they don't have leaves Sam's alone.
    await pinDashboard(db, alex, id, false);
    expect(await pinned(sam)).toEqual(["Trip"]);
    await pinDashboard(db, sam, id, false);
    expect(await pinned(sam)).toEqual([]);
  });

  it("can't be put on what the person can't open", async () => {
    const [mine, gone] = [await add("Gifts", { visibility: "private" }), await add("Old")];
    await deleteDashboard(db, alex, gone.id);
    const no = { ok: false, reason: "not_found" };
    expect(await pinDashboard(db, sam, mine.id, true)).toEqual(no);
    expect(await pinDashboard(db, alex, gone.id, true)).toEqual(no);
    expect(await pinDashboard(db, stranger, (await add("Trip")).id, true)).toEqual(no);
    expect(await pinDashboard(db, alex, "nope", true)).toEqual({ ok: false, reason: "invalid" });
    expect(await pinDashboard(db, alex, mine.id, "yes" as never)).toEqual({ ok: false, reason: "invalid" });
  });

  it("disappear with a deleted or hidden dashboard, and come back with it", async () => {
    const { id } = await add("Trip");
    await pinDashboard(db, sam, id, true);
    await change(id, { visibility: "private" });
    expect(await pinned(sam)).toEqual([]);
    await change(id, { visibility: "shared" });
    expect(await pinned(sam)).toEqual(["Trip"]);
    const removed = await deleteDashboard(db, alex, id);
    expect(await pinned(sam)).toEqual([]);
    if (removed.ok) await restoreDashboard(db, alex, id, removed.dashboard.version);
    expect(await pinned(sam)).toEqual(["Trip"]);
  });
});

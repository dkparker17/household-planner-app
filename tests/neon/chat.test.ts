import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { decide, finishMessage, holdChanges, holdPlan, MESSAGES_PER_DAY, startMessage } from "@/server/data/chat";
import { createDashboard, listDashboards, updateDashboard } from "@/server/data/dashboards";
import { createEvent, deleteEvent, listEvents, updateEvent } from "@/server/data/events";
import type { HeldPlan } from "@/server/data/plans";
import { listTags } from "@/server/data/tags";
import { createTask, listTasks, updateTask } from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, chatMessages } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { addHousehold } from "../helpers/household";
import { createNeonTestDb } from "../helpers/neon";

let a: Database;
let b: Database;
let drop: () => Promise<void>;
let alex: Viewer;

beforeAll(async () => {
  const neon = await createNeonTestDb(2);
  [a, b] = neon.instances;
  drop = neon.drop;
});
afterAll(() => drop?.());
beforeEach(async () => {
  [alex] = await addHousehold(a, "Alex", "Sam");
});

const send = (db: Database, id: string = crypto.randomUUID()) => startMessage(db, alex, { id, text: "Hi" });
const outcome = { reply: "Done", model: "fake", usage: { rounds: 1, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
const rounds = Array.from({ length: 10 }, (_, i) => i + 1);

it.each(rounds)("two messages sent at once can't both start (round %i)", async () => {
  const results = await Promise.all([send(a), send(b)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results).toContainEqual({ ok: false, reason: "busy" });
});

it.each(rounds)("the same message sent twice at once is saved once (round %i)", async () => {
  const id = crypto.randomUUID();
  const results = await Promise.all([send(a, id), send(b, id)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results).toContainEqual({ ok: false, reason: "already_sent" });
});

it("two messages at once can't pass the daily limit together", async () => {
  const row = { householdId: alex.householdId, userId: alex.userId, role: "user", content: "Hi", status: "done" } as const;
  await a.insert(chatMessages).values(Array.from({ length: MESSAGES_PER_DAY - 1 }, () => row));
  await Promise.all([send(a), send(b)]);
  expect(await a.select().from(chatMessages).where(eq(chatMessages.userId, alex.userId))).toHaveLength(MESSAGES_PER_DAY);
});

async function heldDeletion() {
  const task = await createTask(a, alex, { title: "Old", visibility: "shared" });
  const message = await send(a);
  if (!task.ok || !message.ok) throw new Error("setup failed");
  await holdChanges(a, alex, message.id, [{ type: "task", action: "delete", id: task.task.id }]);
  await finishMessage(a, alex, message.id, outcome);
  const card = await a.query.chatConfirmations.findFirst({ where: (t, { eq }) => eq(t.messageId, message.id) });
  return { task: task.task, cardId: card!.id };
}
const deletions = async (id: string) =>
  (await a.select().from(activityLog).where(eq(activityLog.itemId, id))).filter((e) => e.action === "delete").length;

it.each(rounds)("pressing approve twice at once applies it once (round %i)", async () => {
  const { task, cardId } = await heldDeletion();
  const results = await Promise.all([decide(a, alex, cardId, true), decide(b, alex, cardId, true)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results).toContainEqual({ ok: false, reason: "decided" });
  expect(await deletions(task.id)).toBe(1);
});

it.each(rounds)("approve and decline at once give one clear outcome (round %i)", async () => {
  const { task, cardId } = await heldDeletion();
  const [approved, declined] = await Promise.all([decide(a, alex, cardId, true), decide(b, alex, cardId, false)]);
  expect([approved.ok, declined.ok].filter(Boolean)).toHaveLength(1);
  expect(await deletions(task.id)).toBe(approved.ok ? 1 : 0);
});

it.each(rounds)("two people approving the same new tag at once create it once (round %i)", async () => {
  const [one, two] = await addHousehold(a, "One", "Two");
  const cards = await Promise.all(
    [one, two].map(async (viewer) => {
      const task = await createTask(a, viewer, { title: "Weed", visibility: "shared" });
      const message = await startMessage(a, viewer, { id: crypto.randomUUID(), text: "Hi" });
      if (!task.ok || !message.ok) throw new Error("setup failed");
      await holdChanges(a, viewer, message.id, [{ type: "task", action: "tag", id: task.task.id, newTags: ["Garden"] }]);
      await finishMessage(a, viewer, message.id, outcome);
      const card = await a.query.chatConfirmations.findFirst({ where: (t, { eq }) => eq(t.messageId, message.id) });
      return { id: card!.id, taskId: task.task.id };
    }),
  );
  const results = await Promise.all([decide(a, one, cards[0].id, true), decide(b, two, cards[1].id, true)]);
  expect(results).toEqual(Array(2).fill({ ok: true, status: "approved", refused: [] }));
  const [tag, ...others] = await listTags(a, one);
  expect(others).toEqual([]);
  expect((await listTasks(a, one)).map((task) => task.tagIds)).toEqual([[tag.id], [tag.id]]);
});

it("saving a task doesn't wait for that person's message to be saved", async () => {
  const task = await createTask(a, alex, { title: "Mine", visibility: "shared" });
  if (!task.ok) throw new Error(task.reason);
  const [message, edit, made] = await Promise.all([
    send(a),
    updateTask(b, alex, task.task.id, 1, { assigneeId: alex.userId }),
    createTask(b, alex, { title: "Another", visibility: "shared" }),
  ]);
  expect([message.ok, edit.ok, made.ok]).toEqual([true, true, true]);
});

it.each(rounds)("approving a reset never discards a date changed at the same moment (round %i)", async () => {
  const [one, two] = await addHousehold(a, "One", "Two");
  const repeats = { every: "week", until: null } as const;
  const when = (day: string) => ({ allDay: true, startDate: day, endDate: day }) as const;
  const made = await createEvent(a, one, { title: "Piano", visibility: "shared", person: "both", when: when("2027-01-05"), repeats });
  const message = await startMessage(a, one, { id: crypto.randomUUID(), text: "Hi" });
  if (!made.ok || !message.ok) throw new Error("setup failed");
  const { id } = made.event;
  await deleteEvent(a, two, id, undefined, { scope: "one", date: "2027-01-12" });
  await holdChanges(a, one, message.id, [
    {
      type: "event",
      action: "update",
      id,
      version: 2,
      changes: { when: when("2027-01-06") },
      dates: { scope: "all", date: "2027-01-05", reset: true },
      resets: 1,
      about: { when: when("2027-01-05"), repeats },
    },
  ]);
  await finishMessage(a, one, message.id, outcome);
  const card = await a.query.chatConfirmations.findFirst({ where: (t, { eq }) => eq(t.messageId, message.id) });
  const [approved, edited] = await Promise.all([
    decide(a, one, card!.id, true),
    updateEvent(b, two, id, 2, { title: "Exam" }, undefined, { scope: "one", date: "2027-01-19" }),
  ]);
  const reset = approved.ok && approved.refused.length === 0;
  expect(reset).toBe(!edited.ok); // Whoever came second is told.
  const found = await listEvents(a, two, { from: "2027-01-01", to: "2027-01-31" });
  const titles = found.ok ? found.events.map((event) => event.title) : [];
  expect(titles).toEqual(reset ? Array(4).fill("Piano") : ["Piano", "Exam", "Piano"]);
});

const plan = (title: string): HeldPlan => ({
  type: "dashboard",
  action: "build",
  plan: {
  visibility: "shared" as const,
  dashboards: [
    { title, icon: "board" as const, goal: "", inside: null, page: [], tags: ["Exam"] },
    { title: `${title} plan`, icon: "board" as const, goal: "", inside: 0, page: [], tags: [] },
  ],
  tasks: [{ title: "Read", inside: 1, dueDate: "2027-01-14", priority: "normal" as const, assigneeId: null, page: [], tags: ["Exam"] }],
  events: [],
  },
});

it.each(rounds)("a draft can be approved or replaced at the same moment, but never both (round %i)", async () => {
  const [one] = await addHousehold(a, "One", "Two");
  const say = async () => {
    const message = await startMessage(a, one, { id: crypto.randomUUID(), text: "Hi" });
    if (!message.ok) throw new Error(message.reason);
    return message.id;
  };
  const first = await say();
  const held = await holdPlan(a, one, first, plan("Old"));
  if (!held.ok) throw new Error("setup failed");
  await finishMessage(a, one, first, outcome);
  const second = await say();
  const [approved, replaced] = await Promise.all([
    decide(a, one, held.id, true),
    holdPlan(b, one, second, plan("New"), held.id),
  ]);
  expect([approved.ok, replaced.ok].filter(Boolean)).toHaveLength(1);
  const saved = (await listDashboards(a, one)).map(({ title }) => title);
  expect(saved).toEqual(approved.ok ? ["Old", "Old plan"] : []);
});

it.each(rounds)("two people approving drafts with the same new tag at once both get everything (round %i)", async () => {
  const people = await addHousehold(a, "One", "Two");
  const cards = await Promise.all(
    people.map(async (viewer, i) => {
      const message = await startMessage(a, viewer, { id: crypto.randomUUID(), text: "Hi" });
      if (!message.ok) throw new Error(message.reason);
      const held = await holdPlan(a, viewer, message.id, plan(`Draft ${i}`));
      await finishMessage(a, viewer, message.id, outcome);
      return held.ok ? held.id : "";
    }),
  );
  const results = await Promise.all([decide(a, people[0], cards[0], true), decide(b, people[1], cards[1], true)]);
  expect(results).toEqual(Array(2).fill({ ok: true, status: "approved", refused: [] }));
  expect(await listTags(a, people[0])).toHaveLength(1);
  expect(await listDashboards(a, people[0])).toHaveLength(4);
  expect(await listTasks(a, people[0])).toHaveLength(2);
});

it.each(rounds)("changes to a dashboard and an edit to a task in them, at once: all of one, then the other is told (round %i)", async () => {
  const [one, two] = await addHousehold(a, "One", "Two");
  const board = await createDashboard(a, one, { title: "Exam", visibility: "shared" });
  if (!board.ok) throw new Error(board.reason);
  const { id } = board.dashboard;
  const [read, quiz] = await Promise.all(["Read", "Quiz"].map((title) => createTask(a, one, { title, visibility: "shared", dashboardId: id })));
  if (!read.ok || !quiz.ok) throw new Error("setup failed");
  const message = await startMessage(a, one, { id: crypto.randomUUID(), text: "Hi" });
  if (!message.ok) throw new Error(message.reason);
  const held = await holdPlan(a, one, message.id, {
    type: "dashboard",
    action: "rework",
    plan: {
      id,
      dashboards: [{ title: "Week one", icon: "board", goal: "", page: [], tags: [], visibility: "shared", inside: id }],
      tasks: [],
      events: [],
      changed: [{ type: "task", id: read.task.id, version: 1, changes: { inside: 0 } }],
      deleted: [{ type: "task", id: quiz.task.id, version: 1 }],
    },
  });
  if (!held.ok) throw new Error("setup failed");
  await finishMessage(a, one, message.id, outcome);
  const [approved, edited, moved] = await Promise.all([
    decide(a, one, held.id, true),
    updateTask(b, two, quiz.task.id, 1, { title: "Big quiz" }),
    // Takes the same locks for places, from the other side.
    updateDashboard(b, two, id, 1, { parentId: null, goal: "Pass" }),
  ]);
  const done = approved.ok && approved.refused.length === 0;
  expect(done).toBe(!edited.ok);
  expect(moved.ok).toBe(true); // The changes don't touch the dashboard's own page.
  expect((await listDashboards(a, one)).map(({ title }) => title)).toEqual(done ? ["Exam", "Week one"] : ["Exam"]);
  expect((await listTasks(a, one)).map(({ title }) => title).sort()).toEqual(done ? ["Read"] : ["Big quiz", "Read"]);
});

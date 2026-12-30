import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { describeHeld } from "@/lib/chat-words";
import { byDueDay, splitTasks } from "@/lib/dashboards";
import { addDays, formatClock, formatDue } from "@/lib/dates";
import { isKnownChange } from "@/lib/known-change";
import { describePlan, describeRework, type HeldPlan, type HeldRework } from "@/lib/plan-words";
import { groupTasks } from "@/lib/today";
import { answerMessage } from "@/server/chat/answer";
import type { Ask } from "@/server/chat/claude";
import { decide, listExchanges } from "@/server/data/chat";
import { createDashboard } from "@/server/data/dashboards";
import { createTask, getTask, listTasks, setTaskCompleted, updateTask, type NewTask, type Task, type TaskChanges } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import { exportItem } from "@/server/data/export";
import type { Viewer } from "@/server/data/viewer";
import { tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { fakeClaude, results, type Turn } from "./helpers/claude";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";

let db: Database;
let alex: Viewer;
let sam: Viewer;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [alex, sam] = await addHousehold(db, "Alex Example", "Sam Example");
});

const TODAY = new Date().toISOString().slice(0, 10);
const day = (n: number) => addDays(TODAY, n);
const add = async (input: Partial<NewTask> = {}): Promise<Task> => {
  const made = await createTask(db, alex, { title: "Bank", visibility: "shared", dueDate: TODAY, dueTime: "14:30", ...input });
  if (!made.ok) throw new Error(made.reason);
  return made.task;
};
const edit = (task: Task, changes: TaskChanges) => updateTask(db, sam, task.id, task.version, changes);
const titles = (list: { title: string }[]) => list.map(({ title }) => title);

describe("a task's time", () => {
  it("is saved and shown to both people exactly as it was given", async () => {
    const task = await add();
    expect(task).toMatchObject({ dueDate: TODAY, dueTime: "14:30" });
    expect(await getTask(db, sam, task.id)).toMatchObject({ task: { dueTime: "14:30" } });
    expect(await listTasks(db, sam)).toMatchObject([{ dueTime: "14:30" }]);
    expect(await add({ dueTime: undefined })).toMatchObject({ dueTime: null });
  });

  it("needs a date, and goes when the date does", async () => {
    const refused = { ok: false, reason: "time_needs_date" };
    expect(await createTask(db, alex, { title: "Bank", visibility: "shared", dueTime: "09:00" })).toEqual(refused);
    const undated = await add({ dueDate: null, dueTime: null });
    expect(await edit(undated, { dueTime: "09:00" })).toEqual(refused);
    expect(await edit(undated, { dueTime: "09:00", dueDate: TODAY })).toMatchObject({ task: { dueTime: "09:00" } });
    const task = await add();
    expect(await edit(task, { dueDate: null, dueTime: "09:00" })).toEqual(refused);
    expect(await edit(task, { dueDate: null })).toMatchObject({ ok: true, task: { dueDate: null, dueTime: null } });
  });

  it("stays when only the date changes, and can be taken away alone", async () => {
    const moved = await edit(await add(), { dueDate: day(3) });
    if (!moved.ok) throw new Error(moved.reason);
    expect(moved.task).toMatchObject({ dueDate: day(3), dueTime: "14:30" });
    expect(await edit(moved.task, { dueTime: null })).toMatchObject({ task: { dueDate: day(3), dueTime: null } });
  });

  it.each(["24:00", "9:00", "09:60", "09:00:00", "9 am", ""])("can't be %j", async (dueTime) => {
    expect(await createTask(db, alex, { title: "Bank", visibility: "shared", dueDate: TODAY, dueTime })).toEqual({ ok: false, reason: "invalid" });
  });

  it("is checked by the database itself", async () => {
    const { id } = await add();
    const set = (values: object) => db.update(tasks).set(values).where(eq(tasks.id, id));
    await expect(set({ dueTime: "25:00" })).rejects.toThrow();
    await expect(set({ dueTime: "09:00\n" })).rejects.toThrow();
    await expect(set({ dueDate: null })).rejects.toThrow();
  });

  it("goes to the next one of a task that repeats", async () => {
    const task = await add({ repeats: { every: "week" } });
    await setTaskCompleted(db, alex, task.id, true, undefined, TODAY);
    expect((await listTasks(db, alex)).filter((each) => !each.completedAt)).toMatchObject([{ dueDate: day(7), dueTime: "14:30" }]);
  });
});

describe("in a list", () => {
  it("comes in order of time within its day, before tasks without one", async () => {
    await add({ title: "any", dueTime: null, priority: "high" });
    await add({ title: "late", dueTime: "18:00" });
    await add({ title: "tomorrow", dueDate: day(1), dueTime: "07:00" });
    await add({ title: "early", dueTime: "08:00" });
    const order = ["early", "late", "any", "tomorrow"];
    const list = await listTasks(db, alex);
    expect(titles(list)).toEqual(order);
    const { open } = splitTasks([...list].reverse());
    expect(titles(open)).toEqual(order);
    expect(titles(byDueDay(open, TODAY)[0].tasks)).toEqual(order.slice(0, 3));
  });

  it("isn't overdue until its day has passed", async () => {
    await add({ dueTime: "00:01" });
    const list = await listTasks(db, alex);
    expect(groupTasks(list, TODAY).today).toHaveLength(1);
    expect(groupTasks(list, day(1)).overdue).toHaveLength(1);
  });

  it("is written the way the device writes times", () => {
    expect([formatClock("00:05"), formatClock("14:30")]).toEqual(["12:05 AM", "2:30 PM"]);
    expect(formatDue({ dueDate: "2027-01-12", dueTime: "09:00" }, "2027-01-01")).toBe("Tue, Jan 12, 9:00 AM");
    expect(formatDue({ dueDate: "2027-01-12", dueTime: null }, "2027-01-01")).toBe("Tue, Jan 12");
    expect(formatDue({ dueDate: null, dueTime: null }, "2027-01-01")).toBe("");
  });

  it("is in the downloaded file", async () => {
    const { id } = await add({ dueDate: "2027-01-12" });
    expect(JSON.stringify(await exportItem(db, alex, { type: "task", id }))).toContain("Jan 12, 2027, 2:30 PM");
  });
});

const done: Turn = { text: "Done." };
async function say(turns: Turn[]) {
  const claude = fakeClaude(...turns);
  const id = crypto.randomUUID();
  const sent = await answerMessage({ db, claude }, alex, { id, text: "Hello" }, "UTC", () => {});
  if (!sent.ok) throw new Error(sent.reason);
  await sent.finished;
  const [exchange] = await listExchanges(db, alex, id);
  expect(exchange.confirmation?.changes.every(isKnownChange) ?? true).toBe(true);
  return { id, card: exchange.confirmation!, asked: claude.asked };
}
const result = (request: Ask, i = 0) => results(request)[i].body;
const known = () => ({
  members: [
    { id: alex.userId, name: "Alex Example", color: "blue" as const, isViewer: true },
    { id: sam.userId, name: "Sam Example", color: "gold" as const, isViewer: false },
  ],
  tags: [],
  today: TODAY,
});

describe("Claude", () => {
  it("adds a task with a time, sees it, and is told what is wrong", async () => {
    const { asked } = await say([
      { tools: [["create_task", { title: "Bank", visibility: "shared", dueTime: "17:00" }]] },
      { tools: [["create_task", { title: "Bank", visibility: "shared", dueDate: day(1), dueTime: "17:00" }]] },
      { tools: [["list_tasks", {}]] },
      done,
    ]);
    expect(result(asked[1]).error).toMatch(/time needs a due date/);
    expect(JSON.stringify(result(asked[3]))).toContain('"dueTime":"17:00"');
    expect(await listTasks(db, alex)).toMatchObject([{ dueDate: day(1), dueTime: "17:00" }]);
  });

  it("can take a date away without knowing about the time, and Undo brings back both", async () => {
    const task = await add();
    const { id } = await say([{ tools: [["list_tasks", {}]] }, { tools: [["update_task", { id: task.id, dueDate: null }]] }, done]);
    expect(await listTasks(db, alex)).toMatchObject([{ dueDate: null, dueTime: null }]);
    await undoBatch(db, alex, id);
    expect(await listTasks(db, alex)).toMatchObject([{ dueDate: TODAY, dueTime: "14:30" }]);
  });

  it("drafts a dashboard with one, and the card says so", async () => {
    const plan = (task: object) => ({ visibility: "shared", dashboards: [{ name: "Home", icon: "home" }], tasks: [{ title: "Bank", ...task }] });
    const { asked, card } = await say([
      { tools: [["draft_dashboard", plan({ dueTime: "17:00" })]] },
      { tools: [["draft_dashboard", plan({ dueDate: day(1), dueTime: "5 pm" })]] },
      { tools: [["draft_dashboard", plan({ dueDate: day(1), dueTime: "17:00" })]] },
      done,
    ]);
    expect(result(asked[1]).error).toMatch(/needs a dueDate too/);
    expect(result(asked[2]).error).toMatch(/HH:MM/);
    expect(JSON.stringify(result(asked[3]))).toContain(`${day(1)}T17:00: Bank`);
    expect(describePlan((card.changes[0] as HeldPlan).plan, known()).dashboards[0].tasks[0].details[0]).toMatch(/^Due .+, 5:00 PM$/);
    const { asked: again } = await say([{ tools: [["get_dashboard_drafts", {}]] }, done]);
    expect(JSON.stringify(result(again[1]))).toContain('"dueTime":"17:00"');
    expect(await decide(db, alex, card.id, true)).toMatchObject({ ok: true, refused: [] });
    expect(await listTasks(db, alex)).toMatchObject([{ dueDate: day(1), dueTime: "17:00" }]);
  });

  it("changes one in a saved dashboard, but not without a date", async () => {
    const made = await createDashboard(db, alex, { title: "Home", visibility: "shared" });
    if (!made.ok) throw new Error(made.reason);
    const home = made.dashboard.id;
    const bank = await add({ dashboardId: home });
    const undated = await add({ title: "Shelf", dashboardId: home, dueDate: null, dueTime: null });
    const change = (id: string, values: object): Turn => ({ tools: [["rework_dashboard", { id: home, changeTasks: [{ id, ...values }] }]] });
    const { asked, card } = await say([
      { tools: [["get_dashboard", { id: home }]] },
      change(undated.id, { dueTime: "17:00" }),
      change(bank.id, { dueDate: null, dueTime: "17:00" }),
      change(bank.id, { dueTime: "17:00" }),
      done,
    ]);
    expect(result(asked[2]).error).toMatch(/needs a dueDate too/);
    expect(result(asked[3]).error).toMatch(/needs a dueDate too/);
    expect(describeRework(card.changes[0] as HeldRework, known()).groups[0].lines[0].details).toEqual(["Due at 5:00 PM"]);
    expect(await decide(db, alex, card.id, true)).toMatchObject({ ok: true, refused: [] });
    expect(await getTask(db, alex, bank.id)).toMatchObject({ task: { dueDate: TODAY, dueTime: "17:00" } });
  });

  it("has every change of time in words on a card", () => {
    const words = (changes: TaskChanges) => describeHeld({ type: "task", action: "update", id: "1", version: 1, title: "Bank", changes }, known()).details;
    const date = "2027-01-12";
    expect(words({ dueTime: "09:00" })).toEqual(["Due at 9:00 AM"]);
    expect(words({ dueTime: null })).toEqual(["No time"]);
    expect(words({ dueDate: null, dueTime: null })).toEqual(["No due date"]);
    expect(words({ dueDate: date, dueTime: "09:00" })[0]).toMatch(/^Due .*Jan 12.*, 9:00 AM$/);
    expect(words({ dueDate: date, dueTime: null })).toHaveLength(2);
  });
});

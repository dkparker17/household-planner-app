import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { describeHeld } from "@/lib/chat-words";
import { addDays } from "@/lib/dates";
import { isKnownChange } from "@/lib/known-change";
import { describePlan, describeRework, type HeldPlan, type HeldRework } from "@/lib/plan-words";
import { answerMessage } from "@/server/chat/answer";
import type { Ask } from "@/server/chat/claude";
import { buildSystem } from "@/server/chat/prompt";
import { decide, listExchanges } from "@/server/data/chat";
import { createDashboard } from "@/server/data/dashboards";
import { createTask, listTasks, setTaskCompleted, type NewTask } from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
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
const fortnightly = { every: "week" as const, interval: 2, until: null };
const look: Turn = { tools: [["list_tasks", {}]] };
const done: Turn = { text: "Done." };
const ok = { ok: true, status: "approved", refused: [] };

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
const add = async (input: Partial<NewTask> = {}) => {
  const made = await createTask(db, alex, { title: "Bins", visibility: "shared", dueDate: TODAY, repeats: fortnightly, ...input });
  if (!made.ok) throw new Error(made.reason);
  return made.task;
};
const open = async () => (await listTasks(db, alex)).filter((task) => !task.completedAt);
const known = () => ({
  members: [
    { id: alex.userId, name: "Alex Example", color: "teal" as const, isViewer: true },
    { id: sam.userId, name: "Sam Example", color: "coral" as const, isViewer: false },
  ],
  tags: [],
  today: TODAY,
});
const words = (change: unknown) => {
  const { what, details } = describeHeld(change as Parameters<typeof describeHeld>[0], known());
  return [what, ...details].join(" | ");
};

describe("setting how a task repeats", () => {
  it("adds one straight away, and shows Claude how it repeats", async () => {
    const { asked } = await say([
      { tools: [["create_task", { title: "Bins", visibility: "shared", dueDate: day(1), repeats: fortnightly }]] },
      look,
      done,
    ]);
    expect(result(asked[1])).toMatchObject({ saved: { dueDate: day(1), repeats: fortnightly } });
    expect(result(asked[2])).toMatchObject({ tasks: [{ title: "Bins", repeats: fortnightly }] });
    expect(await open()).toMatchObject([{ title: "Bins", repeats: fortnightly }]);
  });

  it("changes the pattern, or stops it and keeps the task", async () => {
    const { id } = await add();
    const monthly = { every: "month", interval: 3, until: day(400) };
    await say([look, { tools: [["update_task", { id, repeats: monthly }]] }, done]);
    expect(await open()).toMatchObject([{ id, repeats: monthly }]);
    await say([look, { tools: [["update_task", { id, repeats: null }]] }, done]);
    expect(await open()).toMatchObject([{ id, repeats: null, dueDate: TODAY }]);
  });

  it("says what is missing or wrong, and saves nothing", async () => {
    const create = (more: object) => ["create_task", { title: "Bins", visibility: "shared", ...more }] as [string, unknown];
    const { asked } = await say([
      {
        tools: [
          create({ repeats: fortnightly }),
          create({ dueDate: TODAY, repeats: { ...fortnightly, until: day(-1) } }),
          create({ dueDate: TODAY, repeats: { ...fortnightly, interval: 0 } }),
          create({ dueDate: TODAY, repeats: { ...fortnightly, interval: 1.5 } }),
          create({ dueDate: TODAY, repeats: { ...fortnightly, every: "weekday" } }),
        ],
      },
      done,
    ]);
    expect(results(asked[1]).every(({ isError }) => isError)).toBe(true);
    expect(result(asked[1], 0).error).toMatch(/needs a due date/);
    expect(result(asked[1], 1).error).toMatch(/last date/);
    expect(await open()).toEqual([]);
  });

  it("tells Claude when the next one is due, and nothing when there is none", async () => {
    const { id } = await add();
    const once = await add({ title: "Once", repeats: null });
    const { asked } = await say([look, { tools: [["complete_task", { id, completed: true }], ["complete_task", { id: once.id, completed: true }]] }, done]);
    expect(result(asked[2], 0)).toMatchObject({ saved: { done: true }, nextOneIsDue: day(14) });
    expect(result(asked[2], 1)).not.toHaveProperty("nextOneIsDue");
    expect(await open()).toMatchObject([{ title: "Bins", dueDate: day(14) }]);
  });

  it("explains the rules in its instructions", () => {
    const [{ text }] = buildSystem([], "UTC", new Date());
    expect(text).toMatch(/Finishing it adds the one after, so never add copies/);
    expect(text).toMatch(/Deleting it also stops it/);
  });
});

describe("the card", () => {
  it("says that deleting an open one stops it, and deletes it when approved", async () => {
    const { id } = await add();
    const once = await add({ title: "Once", repeats: null });
    const finished = await add({ title: "Finished" });
    await setTaskCompleted(db, alex, finished.id, true);
    const { card } = await say([look, { tools: [id, once.id, finished.id].map((each) => ["delete_task", { id: each }]) }, done]);
    expect(card.changes.map(words)).toEqual(["Delete “Bins” | It also stops repeating", "Delete “Once”", "Delete “Finished”"]);
    expect(await decide(db, alex, card.id, true)).toMatchObject(ok);
    expect((await open()).map(({ title }) => title)).toEqual(["Finished"]); // Its next one goes on.
  });

  it("says that moving one moves the dates after it, unless it gets a new pattern or stops", () => {
    const change = (changes: object, repeating?: true) => words({ type: "task", action: "update", id: "1", version: 1, title: "Bins", changes, ...(repeating && { repeating }) });
    expect(change({ dueDate: TODAY }, true)).toMatch(/The dates after it move with it$/);
    expect(change({ dueDate: TODAY })).not.toMatch(/move with it/);
    expect(change({ dueDate: TODAY, repeats: fortnightly }, true)).toMatch(/Every 2 weeks$/);
    expect(change({ dueDate: null, repeats: null }, true)).toBe("Change “Bins” | No due date | Stops repeating");
  });

  it("is not offered by a page that doesn't know something about the pattern", () => {
    const create = (repeats: object, type = "task") => isKnownChange({ type, action: "create", title: "Bins", input: { title: "Bins", repeats } } as never);
    expect(create(fortnightly)).toBe(true);
    expect(create({ ...fortnightly, skip: 1 })).toBe(false);
    expect(create({ ...fortnightly, every: "fortnight" })).toBe(false);
    expect(create(fortnightly, "event")).toBe(false);
  });
});

describe("in a dashboard", () => {
  const plan = (task: object) => ({ visibility: "shared", dashboards: [{ name: "Home", icon: "home" }], tasks: [{ title: "Bins", ...task }] });

  it("drafts one, shows it, and saves it when approved", async () => {
    const { asked, card } = await say([
      { tools: [["draft_dashboard", plan({ repeats: fortnightly })]] },
      { tools: [["draft_dashboard", plan({ dueDate: day(1), repeats: fortnightly })]] },
      done,
    ]);
    expect(result(asked[1]).error).toMatch(/repeats, so it needs a dueDate/);
    const { dashboards } = describePlan((card.changes[0] as HeldPlan).plan, known());
    expect(dashboards[0].tasks[0].details.at(-1)).toBe("Every 2 weeks");
    const { asked: again } = await say([{ tools: [["get_dashboard_drafts", {}]] }, done]);
    expect(JSON.stringify(result(again[1]))).toContain('"interval":2');
    expect(await decide(db, alex, card.id, true)).toMatchObject(ok);
    expect(await open()).toMatchObject([{ title: "Bins", dueDate: day(1), repeats: fortnightly }]);
  });

  it("changes, adds and deletes them in a saved one, and says so", async () => {
    const made = await createDashboard(db, alex, { title: "Home", visibility: "shared" });
    if (!made.ok) throw new Error(made.reason);
    const home = made.dashboard.id;
    const [bins, cat, plants] = [
      await add({ dashboardId: home }),
      await add({ title: "Cat", dashboardId: home }),
      await add({ title: "Plants", dashboardId: home }),
    ];
    const { card } = await say([
      { tools: [["get_dashboard", { id: home }]] },
      {
        tools: [
          [
            "rework_dashboard",
            {
              id: home,
              addTasks: [{ title: "Filter", dueDate: day(3), repeats: { every: "month", interval: 3, until: null } }],
              changeTasks: [{ id: bins.id, dueDate: day(2) }, { id: plants.id, repeats: null }],
              deleteTasks: [cat.id],
            },
          ],
        ],
      },
      done,
    ]);
    const { groups } = describeRework(card.changes[0] as HeldRework, known());
    const lines = Object.fromEntries(groups.flatMap((group) => group.lines.map(({ title, details }) => [title, details.join(" | ")])));
    expect(lines.Cat).toBe("It also stops repeating");
    expect(lines.Bins).toMatch(/The dates after it move with it$/);
    expect(lines.Plants).toBe("Stops repeating");
    expect(lines.Filter).toMatch(/Every 3 months/);
    expect(await decide(db, alex, card.id, true)).toMatchObject(ok);
    expect((await open()).map(({ title, dueDate, repeats }) => [title, dueDate, repeats?.interval ?? null]).sort()).toEqual([
      ["Bins", day(2), 2],
      ["Filter", day(3), 3],
      ["Plants", TODAY, null],
    ]);
  });
});

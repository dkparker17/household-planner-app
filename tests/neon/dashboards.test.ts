import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDashboard, getDashboard, listDashboards, pinDashboard, updateDashboard, deleteDashboard, type NewDashboard } from "@/server/data/dashboards";
import { setLinked } from "@/server/data/links";
import { createTask, getTask, updateTask } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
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

const rounds = Array.from({ length: 8 }, (_, i) => i + 1);
async function add(input: Partial<NewDashboard> = {}) {
  const made = await createDashboard(a, owner, { title: "D", visibility: "shared", ...input });
  if (!made.ok) throw new Error(made.reason);
  return made.dashboard.id;
}
async function addTask(dashboardId: string | null = null) {
  const made = await createTask(a, owner, { title: "T", visibility: "shared", dashboardId });
  if (!made.ok) throw new Error(made.reason);
  return made.task.id;
}
const parentOf = async (id: string) => {
  const found = await getDashboard(a, owner, id);
  return found.ok ? found.dashboard.parentId : found.reason;
};

it.each(rounds)("two people can't each put one inside the other (round %i)", async () => {
  const [one, two] = [await add(), await add()];
  const answers = await Promise.all([
    updateDashboard(a, owner, one, 1, { parentId: two }),
    updateDashboard(b, other, two, 1, { parentId: one }),
  ]);
  expect(answers.map((answer) => (answer.ok ? "ok" : answer.reason)).sort()).toEqual(["inside_itself", "ok"]);
  expect([await parentOf(one), await parentOf(two)].filter(Boolean)).toHaveLength(1);
});

it.each(rounds)("a task put in while the dashboard turns private is never left inside (round %i)", async () => {
  const [plan, task] = [await add(), await addTask()];
  const [placed, hidden] = await Promise.all([
    updateTask(b, other, task, 1, { dashboardId: plan }),
    updateDashboard(a, owner, plan, 1, { visibility: "private" }, undefined, { takeOut: true }),
  ]);
  expect(hidden.ok).toBe(true);
  if (!placed.ok) expect(placed.reason).toBe("unknown_dashboard");
  expect(await getTask(b, other, task)).toMatchObject({ ok: true, task: { dashboardId: null } });
});

it.each(rounds)("turning private while the other person edits, links and undoes doesn't deadlock (round %i)", async () => {
  const plan = await add();
  const sub = await add({ parentId: plan });
  const task = await addTask(plan);
  const batchId = crypto.randomUUID();
  await updateTask(b, other, task, 1, { title: "Renamed" }, { source: "claude", batchId });
  const answers = await Promise.all([
    updateDashboard(a, owner, plan, 1, { visibility: "private" }, undefined, { takeOut: true }),
    undoBatch(b, other, batchId),
    setLinked(b, other, { type: "task", id: task }, { type: "dashboard", id: plan }, true),
    updateDashboard(b, other, sub, 1, { title: "Sub" }),
    deleteDashboard(b, other, sub),
  ]);
  expect(answers[0].ok).toBe(true); // The rest may lose the race, but each gets a clean answer.
  const [row] = await a.select().from(tasks).where(eq(tasks.id, task));
  expect(row.dashboardId).toBeNull();
});

it("keeps a shared task out of a private dashboard, whatever the app does", async () => {
  const [mine, task] = [await add({ visibility: "private" }), await addTask()];
  await expect(a.update(tasks).set({ dashboardId: mine }).where(eq(tasks.id, task))).rejects.toThrow();
});

it("stores live blocks with the newer format, and gives them back as they were", async () => {
  const text = (id: string) =>
    ({
      id,
      type: "paragraph",
      props: { backgroundColor: "default", textColor: "default", textAlignment: "left" },
      content: [{ type: "text", text: "Plan", styles: {} }],
      children: [],
    }) as const;
  const list = {
    id: "list",
    type: "taskList",
    props: { from: "here", tag: "", person: owner.userId, dates: "week", byDay: true },
    children: [],
  } as const;
  const id = await add({ page: [text("a"), list] });
  expect(await getDashboard(b, other, id)).toMatchObject({ dashboard: { page: [text("a"), list], pageFormat: 2 } });

  // Without one, an older tab can show the page again.
  await updateDashboard(a, owner, id, 1, { page: [text("a")] });
  expect(await getDashboard(b, other, id)).toMatchObject({ dashboard: { pageFormat: 1 } });
  const naming = { ...list, props: { ...list.props, from: id } };
  expect(await updateDashboard(a, owner, id, 2, { page: [naming] as never })).toEqual({ ok: false, reason: "invalid" });
});

it("keeps one pin when it is pinned twice at once", async () => {
  const id = await add();
  const answers = await Promise.all([a, b, a, b].map((db) => pinDashboard(db, other, id, true)));
  expect(answers.every(({ ok }) => ok)).toBe(true);
  const pin = async (viewer: Viewer) => (await listDashboards(b, viewer)).find((each) => each.id === id)?.pinned;
  expect([await pin(other), await pin(owner)]).toEqual([true, false]);
  await pinDashboard(a, other, id, false);
  expect(await pin(other)).toBe(false);
});

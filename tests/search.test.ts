import { beforeAll, beforeEach, expect, it } from "vitest";
import { searchWords } from "@/lib/search";
import { createDashboard, deleteDashboard } from "@/server/data/dashboards";
import { createEvent } from "@/server/data/events";
import { createNote } from "@/server/data/notes";
import { findItems, searchText } from "@/server/data/search";
import { createTask, setTaskCompleted, type NewTask } from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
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
  [stranger] = await addHousehold(db, "Robin Example");
});

const when = { allDay: true, startDate: "2027-01-14", endDate: "2027-01-14" } as const;
const shared = { visibility: "shared" } as const;
const addTask = async (title: string, input: Partial<NewTask> = {}) => {
  const made = await createTask(db, alex, { title, ...shared, ...input });
  if (!made.ok) throw new Error(made.reason);
  return made.task.id;
};
const addDashboard = async (title: string, goal = "", visibility: "shared" | "private" = "shared") => {
  const made = await createDashboard(db, alex, { title, icon: "board", goal, visibility });
  if (!made.ok) throw new Error(made.reason);
  return made.dashboard;
};
const find = async (text: unknown, viewer = alex) => {
  const found = await findItems(db, viewer, text);
  return found.ok ? found.items : [];
};
const titles = async (text: string, viewer = alex) => (await find(text, viewer)).map((item) => item.title);

it("finds all four kinds, with what a list needs to show them", async () => {
  await addTask("Garden shed", { dueDate: "2027-01-20" });
  await createEvent(db, alex, { title: "Garden party", ...shared, person: "both", when });
  await createNote(db, alex, { title: "Garden ideas", ...shared });
  await addDashboard("Garden");
  const found = await find("garden");
  expect(found.map((item) => item.type).sort()).toEqual(["dashboard", "event", "note", "task"]);
  expect(found.find((item) => item.type === "task")).toMatchObject({ dueDate: "2027-01-20", completed: false, part: "" });
  expect(found.find((item) => item.type === "event")).toMatchObject({ when, repeats: null });
  expect(found.find((item) => item.type === "dashboard")).toMatchObject({ icon: "board" });
});

it("finds a dashboard by its goal, and shows the part that matched", async () => {
  const dashboard = await addDashboard("Summer", "Paint the fence before July");
  expect(await find("fence")).toMatchObject([{ title: "Summer", part: "Paint the fence before July\n" }]);
  await deleteDashboard(db, alex, dashboard.id);
  expect(await find("fence")).toEqual([]);
});

it("never finds the other person's private items, or another household's", async () => {
  await addTask("Secret gift", { visibility: "private" });
  await createEvent(db, alex, { title: "Secret dinner", visibility: "private", person: alex.userId, when });
  await createNote(db, alex, { title: "Plan", visibility: "private", page: page("secret trip") });
  await addDashboard("Party", "secret guests", "private");
  expect(await titles("secret")).toHaveLength(4);
  expect(await titles("secret", sam)).toEqual([]);
  await addDashboard("Shared secret");
  expect(await titles("secret", sam)).toEqual(["Shared secret"]);
  expect(await titles("secret", stranger)).toEqual([]);
});

it("puts finished tasks last, so old copies of a chore don't hide the open one", async () => {
  await addTask("Water plants", { dueDate: "2027-01-20" });
  await createNote(db, alex, { title: "House", ...shared, page: page("water the plants") });
  for (let i = 0; i < 10; i += 1) await setTaskCompleted(db, alex, await addTask("Water plants"), true);
  const found = await findItems(db, alex, "water plants");
  expect(found).toMatchObject({ ok: true, more: true });
  const items = found.ok ? found.items : [];
  expect(items).toHaveLength(8);
  expect(items.slice(0, 3)).toMatchObject([{ type: "task", completed: false }, { type: "note" }, { completed: true }]);
});

it("refuses anything that isn't one to ten words", async () => {
  for (const text of [undefined, 5, "", "  ", "a\0", "x".repeat(201), "a b c d e f g h i j k"]) {
    expect(await findItems(db, alex, text)).toEqual({ ok: false, reason: "invalid" });
  }
  expect(searchWords(" Milk  milk BREAD ")).toEqual(["milk", "bread"]);
});

it("can leave out kinds, as Claude's note search does", async () => {
  await addDashboard("Garage");
  const found = await searchText(db, alex, "garage", { types: ["note", "task", "event"] });
  expect(found).toEqual({ ok: true, found: [], more: false });
});

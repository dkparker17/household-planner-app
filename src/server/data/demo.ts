import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { addDays } from "../../lib/dates";
import { LIVE, type LiveType } from "../../lib/live-blocks";
import type { Block } from "../../lib/page";
import { isTimeZone } from "../../lib/time-zone";
import { inOrder } from "../db/in-order";
import type { Database } from "../db/types";
import { fromMarkdownText } from "../page/markdown";
import { withViewer } from "./access";
import { createDashboard, pinDashboard } from "./dashboards";
import { createEvent } from "./events";
import { setLinked, type ItemRef } from "./links";
import { createNote } from "./notes";
import { createTag } from "./tags";
import { createTask, setTaskCompleted } from "./tasks";
import { startDemoHousehold, type DemoRefusal, type Viewer } from "./viewer";

/** The visitor's own date and time zone, so that "today" in the sample household is their today. */
const theirDay = z.object({ today: z.iso.date(), timeZone: z.string().refine(isTimeZone) });

/** Makes a household for one visitor and fills it. Answers with the person they start as. */
export async function startDemo(
  db: Database,
  visitor: string,
  input: unknown,
): Promise<{ ok: true; viewer: Viewer } | { ok: false; reason: "invalid" } | DemoRefusal> {
  const parsed = theirDay.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const started = await startDemoHousehold(db, visitor);
  if (!started.ok) return started;
  const { alex, sam } = started;
  // Each half is one transaction. If one fails, what is left simply expires like any other demo.
  const shared = await withViewer(db, alex, (tx) => addAlexsItems(tx, alex, sam, parsed.data));
  await withViewer(db, sam, (tx) => addSamsItems(tx, sam, alex, parsed.data, shared));
  return { ok: true, viewer: alex };
}

/** Deletes every demo household whose day is over. Answers with how many there were. */
export async function removeExpiredDemos(db: Database): Promise<number> {
  const { rows } = (await db.execute(sql`select remove_expired_demos() as removed`)) as unknown as { rows: { removed: number }[] };
  return rows[0].removed;
}

/** Whether the database refused a change because this demo household holds as much as it may. */
export const isDemoFull = (error: unknown): boolean =>
  error instanceof Error && ((error as { code?: unknown }).code === "DEMO1" || isDemoFull(error.cause));

type Visitor = z.infer<typeof theirDay>;
type Tags = Record<"home" | "food" | "travel" | "health", string>;

/** The sample is ours, so a refusal is a mistake in it. */
function made<Answer extends { ok: boolean }>(answer: Answer): Extract<Answer, { ok: true }> {
  if (!answer.ok) throw new Error(`The sample household was refused: ${(answer as unknown as { reason: string }).reason}`);
  return answer as Extract<Answer, { ok: true }>;
}

const live = (type: LiveType, settings: Record<string, unknown> = {}): Block =>
  ({
    id: crypto.randomUUID(),
    type,
    props: { ...Object.fromEntries(Object.entries(LIVE[type]).map(([name, { default: usual }]) => [name, usual])), ...settings },
    children: [],
  }) as unknown as Block;

/** Everything goes through the same functions as in the app, so it obeys the same rules. */
function adder(db: Database, viewer: Viewer, { today, timeZone }: Visitor) {
  const day = (plus: number) => addDays(today, plus);
  const at = (plus: number, from: string, to: string) => ({
    allDay: false as const,
    start: `${day(plus)}T${from}`,
    end: `${day(plus)}T${to}`,
    timeZone,
  });
  return {
    day,
    at,
    tag: async (name: string, color: Parameters<typeof createTag>[2]["color"]) => made(await createTag(db, viewer, { name, color })).tag.id,
    task: async (task: Parameters<typeof createTask>[2]) => made(await createTask(db, viewer, task)).task.id,
    finish: async (id: string) => made(await setTaskCompleted(db, viewer, id, true, undefined, today)),
    event: async (event: Parameters<typeof createEvent>[2]) => made(await createEvent(db, viewer, event)).event.id,
    note: async (note: Parameters<typeof createNote>[2]) => made(await createNote(db, viewer, note)).note.id,
    dashboard: async (dashboard: Parameters<typeof createDashboard>[2]) => made(await createDashboard(db, viewer, dashboard)).dashboard.id,
    pin: async (id: string) => made(await pinDashboard(db, viewer, id, true)),
    link: async (one: ItemRef, other: ItemRef) => made(await setLinked(db, viewer, one, other, true)),
  };
}

const SHARED = { visibility: "shared" } as const;
const PRIVATE = { visibility: "private" } as const;

async function addAlexsItems(db: Database, alex: Viewer, sam: Viewer, visitor: Visitor) {
  const { day, at, tag, task, finish, event, note, dashboard, pin, link } = adder(db, alex, visitor);
  const [home, food, travel, health] = await inOrder([
    () => tag("Home", "green"),
    () => tag("Food", "amber"),
    () => tag("Travel", "blue"),
    () => tag("Health", "coral"),
  ]);
  const tags: Tags = { home, food, travel, health };

  const kitchen = await dashboard({
    ...SHARED,
    title: "Kitchen repaint",
    icon: "tools",
    goal: "Done before the neighbors come for dinner",
    tagIds: [home],
    page: [
      ...fromMarkdownText("Two walls in the **new color**, the rest stays white.\n\n## What’s left"),
      live("taskList"),
      ...fromMarkdownText("## Good to know\n\n- One liter covers about 10 m²\n- Four hours between coats\n- Open both windows"),
    ],
  });
  const lisbon = await dashboard({
    ...SHARED,
    title: "Weekend in Lisbon",
    icon: "plane",
    goal: "Pack light, eat well",
    tagIds: [travel],
    page: [
      ...fromMarkdownText("## To do before we go"),
      live("taskList"),
      ...fromMarkdownText("## Places to try\n\n- Tram 28, early in the morning\n- The tile museum\n- Custard tarts, at least twice"),
      live("calendar", { view: "week" }),
    ],
  });
  await pin(kitchen);
  await pin(lisbon);

  await task({ ...SHARED, title: "Water the plants", dueDate: day(0), assigneeId: "both", tagIds: [home], repeats: { every: "week" } });
  await task({ ...SHARED, title: "Take the bins out", dueDate: day(0), dueTime: "19:00", assigneeId: sam.userId, tagIds: [home], repeats: { every: "week" } });
  await task({ ...SHARED, title: "Renew the library books", dueDate: day(-1), assigneeId: alex.userId });
  await task({ ...SHARED, title: "Find a recipe for Saturday", tagIds: [food] });
  const color = await task({ ...SHARED, title: "Choose a paint color", dueDate: day(-2), assigneeId: "both", tagIds: [home], dashboardId: kitchen });
  await finish(color);
  await task({ ...SHARED, title: "Buy paint and two rollers", dueDate: day(1), priority: "high", assigneeId: alex.userId, tagIds: [home], dashboardId: kitchen });
  await task({ ...SHARED, title: "Move the table out of the kitchen", dueDate: day(3), assigneeId: "both", tagIds: [home], dashboardId: kitchen });
  await task({ ...SHARED, title: "Pack chargers and adapters", dueDate: day(9), assigneeId: "both", tagIds: [travel], dashboardId: lisbon });

  const dinner = await event({ ...SHARED, title: "Dinner with the neighbors", location: "At ours", person: "both", when: at(5, "19:00", "22:00"), tagIds: [food] });
  await event({ ...SHARED, title: "Yoga", person: alex.userId, when: at(0, "18:00", "19:00"), tagIds: [health], repeats: { every: "week", until: null } });
  await event({
    ...SHARED,
    title: "Lisbon",
    person: "both",
    when: { allDay: true, startDate: day(10), endDate: day(13) },
    tagIds: [travel],
    dashboardId: lisbon,
  });

  const groceries = await note({
    ...SHARED,
    title: "Groceries",
    tagIds: [food],
    page: fromMarkdownText("- [ ] Olive oil\n- [ ] Lemons\n- [x] Coffee\n- [ ] Something for the neighbors’ kids"),
  });
  await link({ type: "note", id: groceries }, { type: "event", id: dinner });
  await note({
    ...SHARED,
    title: "How this demo works",
    page: fromMarkdownText(
      "You’re in a made-up household of two people, **Alex** and **Sam**.\n\n" +
        "- Everything marked as private is only visible to the person who made it. Use the switch at the top to look as the other one.\n" +
        "- Change anything you like. Nobody else can see this household, and it is deleted after a day.\n" +
        "- Please don’t write down anything real.",
    ),
  });

  // What Sam can't see.
  const birthday = await dashboard({
    ...PRIVATE,
    title: "Sam’s birthday",
    icon: "heart",
    goal: "Keep it a surprise",
    page: [...fromMarkdownText("Only Alex can see this page and what is in it."), live("taskList")],
  });
  await task({ ...PRIVATE, title: "Order Sam’s birthday cake", dueDate: day(0), assigneeId: alex.userId, dashboardId: birthday });
  await task({ ...PRIVATE, title: "Write the card", dueDate: day(4), assigneeId: alex.userId, dashboardId: birthday });
  await event({ ...PRIVATE, title: "Pick up Sam’s present", person: alex.userId, when: at(2, "12:30", "13:00") });
  await note({ ...PRIVATE, title: "Gift ideas for Sam", page: fromMarkdownText("- [x] Running watch\n- [ ] Concert tickets\n- [ ] A better coffee grinder") });
  return { tags, lisbon };
}

async function addSamsItems(db: Database, sam: Viewer, alex: Viewer, visitor: Visitor, { tags, lisbon }: { tags: Tags; lisbon: string }) {
  const { day, at, task, event, note, dashboard, pin } = adder(db, sam, visitor);
  await task({ ...SHARED, title: "Book the airport train", dueDate: day(2), priority: "high", assigneeId: sam.userId, tagIds: [tags.travel], dashboardId: lisbon });
  await task({ ...SHARED, title: "Ask the neighbors about allergies", dueDate: day(1), assigneeId: alex.userId, tagIds: [tags.food] });
  await event({ ...SHARED, title: "Dentist", person: sam.userId, when: at(1, "14:00", "14:45"), tagIds: [tags.health] });
  await note({
    ...SHARED,
    title: "About the house",
    tagIds: [tags.home],
    page: fromMarkdownText("| What | Where |\n| --- | --- |\n| Water shutoff | Under the sink |\n| Spare key | With the neighbors |\n| Fuse box | Hallway, behind the coats |"),
  });

  // What Alex can't see.
  const marathon = await dashboard({
    ...PRIVATE,
    title: "Half marathon",
    icon: "dumbbell",
    goal: "Finish with a smile",
    page: [...fromMarkdownText("Only Sam can see this page and what is in it."), live("taskList")],
  });
  await pin(marathon);
  await task({ ...PRIVATE, title: "Easy run, 5 km", dueDate: day(0), assigneeId: sam.userId, tagIds: [tags.health], dashboardId: marathon });
  await task({ ...PRIVATE, title: "Buy running socks", dueDate: day(3), assigneeId: sam.userId, dashboardId: marathon });
  await event({ ...PRIVATE, title: "Long run", person: sam.userId, when: at(4, "08:00", "09:30"), repeats: { every: "week", until: null }, dashboardId: marathon });
  await note({ ...PRIVATE, title: "Surprise breakfast for Alex", page: fromMarkdownText("1. Set the alarm for 7\n2. Fresh bread from the corner\n3. Don’t wake Alex") });
}

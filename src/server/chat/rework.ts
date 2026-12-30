import "server-only";
import { LIVE_NAMES, isLive } from "../../lib/live-blocks";
import { plainText, type Block, type BlockEdit } from "../../lib/page";
import { MAX_DASHBOARDS, MAX_ITEMS, type DashboardRework, type PlanPlace } from "../data/plans";
import { createReader, describeNew, NOBODY, partsOf, same, timesOf, type Setting } from "./draft";
import type { Call } from "./schemas";
import { resolveWhen } from "./times";
import type { PlannerEvent } from "../data/events";

// Turns the changes Claude wants to make to a saved dashboard into exactly what would be saved,
// using only what it has looked at in this answer, and back again to change them.

type Input = Omit<Extract<Call, { name: "rework_dashboard" }>["input"], "replaces">;
/** What Claude has seen of an item. */
type Item = { type: string; title: string; version: number; when?: PlannerEvent["when"]; repeats?: PlannerEvent["repeats"]; repeating?: true; undated?: true };
type SeenDashboard = { title: string; version: number; visibility: "shared" | "private"; page?: Block[] };
type Known = Setting & {
  dashboards: Map<string, SeenDashboard>;
  item: (id: string) => Item | undefined;
  /** The real ID of a block Claude was shown on this dashboard's page. */
  blockId: (dashboardId: string, name: string) => string | undefined;
};
type Changed = DashboardRework["changed"][number];

const given = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

/** A block on a page, wherever it is indented. */
function find(page: Block[], id: string): Block | undefined {
  for (const block of page) {
    const found = block.id === id ? block : find(block.children, id);
    if (found) return found;
  }
}

/** All the changes, or what is wrong with them in words Claude can act on. */
export function toRework(input: Input, known: Known): DashboardRework | string {
  const { dashboards, item, blockId, toPerson, timeZone } = known;
  const main = dashboards.get(input.id);
  if (!main?.page) return "Open the dashboard first, with get_dashboard.";
  const [added, newTasks, newEvents] = [input.addDashboards ?? [], input.addTasks ?? [], input.addEvents ?? []];
  const [pages, tasks, events] = [input.changeDashboards ?? [], input.changeTasks ?? [], input.changeEvents ?? []];
  const [oldTasks, oldEvents] = [input.deleteTasks ?? [], input.deleteEvents ?? []];

  if (added.length + pages.length > MAX_DASHBOARDS) return `One set of changes can add or change ${MAX_DASHBOARDS} dashboards.`;
  const items = [newTasks, newEvents, tasks, events, oldTasks, oldEvents].reduce((sum, list) => sum + list.length, 0);
  if (items > MAX_ITEMS) return `One set of changes can have ${MAX_ITEMS} tasks and events, and this has ${items}. Do the first part, and say so.`;
  if (items + added.length + pages.length === 0) return "Say what to change.";
  const ids = [...pages, ...tasks, ...events].map(({ id }) => id).concat(oldTasks, oldEvents);
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice) return `${twice} is in there twice. Put everything about one item together.`;

  const names = added.map(({ name }) => name);
  const again = names.find((name, i) => names.findIndex((other) => same(other, name)) !== i);
  if (again) return `Two new dashboards are called “${again}”. Give each its own name.`;
  const read = createReader(known, [...added, ...newTasks, ...newEvents, ...pages, ...tasks, ...events].flatMap((each) => each.tags ?? []));

  const plan: DashboardRework = { id: input.id, dashboards: [], tasks: [], events: [], changed: [], deleted: [] };
  /** Where something goes: a new dashboard by its name, or a saved one by its ID. */
  const placeOf = (inside = input.id): { inside: PlanPlace; visibility: "shared" | "private" } | null => {
    const place = names.slice(0, plan.dashboards.length).findIndex((name) => same(name, inside));
    if (place !== -1) return { inside: place, visibility: plan.dashboards[place].visibility };
    const saved = dashboards.get(inside);
    return saved ? { inside, visibility: saved.visibility } : null;
  };
  const nowhere = (title: string, inside = "") =>
    `“${title}” goes in “${inside}”, which is neither a new dashboard above it nor the ID of one you have looked at.`;

  // A new item can be seen by whoever can see the dashboard it goes in.
  for (const { name, icon, goal = "", inside, text = [], tags } of added) {
    const place = placeOf(inside);
    if (!place) return nowhere(name, inside);
    const page = read.pageOf(text);
    if (typeof page === "string") return page;
    plan.dashboards.push({ title: name.trim(), icon, goal: goal.trim(), page, tags: read.tagsOf(tags), ...place });
  }
  for (const each of newTasks) {
    const place = placeOf(each.inside);
    if (!place) return nowhere(each.title, each.inside);
    const task = read.taskOf(each, place.visibility);
    if (typeof task === "string") return task;
    plan.tasks.push({ ...task, ...place });
  }
  for (const each of newEvents) {
    const place = placeOf(each.inside);
    if (!place) return nowhere(each.title, each.inside);
    const event = read.eventOf(each, place.visibility);
    if (typeof event === "string") return event;
    plan.events.push({ ...event, ...place });
  }

  /** What an existing item's `inside` means. Left out, it stays where it is. */
  const moveTo = (title: string, inside: string | null | undefined) => {
    if (inside === undefined || inside === null) return { inside };
    return placeOf(inside) ? { inside: placeOf(inside)!.inside } : nowhere(title, inside);
  };
  /** Adds a change, or says what is wrong with it. */
  function add(change: Omit<Changed, "changes">, title: string, values: Record<string, unknown>, inside: string | null | undefined, tags?: string[]) {
    const place = moveTo(title, inside);
    if (typeof place === "string") return place;
    const changes = given({ ...values, ...place, tags: tags && read.tagsOf(tags) });
    if (Object.keys(changes).length === 0) return `Say what to change about “${title}”.`;
    plan.changed.push({ ...change, changes });
    return null;
  }

  for (const { id, name, icon, goal, inside, tags, edits: wanted } of pages) {
    const saved = dashboards.get(id);
    if (!saved) return `There is no dashboard ${id} among the ones you have looked at.`;
    if (wanted && !saved.page) return `Open “${saved.title}” with get_dashboard first, so you can see its text.`;
    const edits: BlockEdit[] = [];
    const removes: string[] = [];
    for (const { action, block, text = [] } of wanted ?? []) {
      const real = block === null ? null : blockId(id, block);
      if (real === undefined) return `“${saved.title}” has no block ${block}. Use the blocks it shows.`;
      if (real === null && action !== "insert_after") return "Say which block.";
      const blocks = action === "remove" ? [] : read.pageOf(text);
      if (typeof blocks === "string") return blocks;
      if (action !== "remove" && blocks.length === 0) return "Give the new text. To take a block away, use remove.";
      const old = action !== "insert_after" && find(saved.page!, real!);
      // A replaced block keeps what is indented under it.
      if (old) removes.push(isLive(old) ? `[${LIVE_NAMES[old.type]}]` : plainText([action === "replace" ? { ...old, children: [] } : old]));
      edits.push({ action, id: real, blocks });
    }
    const values = { title: name?.trim(), icon, goal: goal?.trim(), ...(edits.length > 0 && { edits }) };
    const about = { type: "dashboard" as const, id, version: saved.version, ...(removes.some(Boolean) && { removes: removes.filter(Boolean) }) };
    const wrong = add(about, saved.title, values, inside, tags);
    if (wrong) return wrong;
  }
  const unseen = (type: string, id: string) => `There is no ${type} ${id} among the ones you have looked at.`;
  for (const { id, title, dueDate, dueTime, priority, assignee, repeats, inside, tags } of tasks) {
    const saved = item(id);
    if (saved?.type !== "task") return unseen("task", id);
    const late = dueDate ? read.passed(saved.title, dueDate) : null;
    if (late) return late;
    const wrongTime = read.wrongTime(saved.title, dueTime, dueDate === undefined ? !saved.undated : dueDate !== null);
    if (wrongTime) return wrongTime;
    const assigneeId = assignee === undefined ? undefined : assignee === "nobody" ? null : toPerson(assignee);
    if (assigneeId === null && assignee !== "nobody") return NOBODY;
    const about = { type: "task" as const, id, version: saved.version, ...(saved.repeating && { repeating: saved.repeating }) };
    const wrong = add(about, saved.title, { title: title?.trim(), dueDate, dueTime, priority, assigneeId, repeats }, inside, tags);
    if (wrong) return wrong;
  }
  for (const { id, title, start, end, timeZone: elsewhere, person, location, inside, tags } of events) {
    const saved = item(id);
    if (saved?.type !== "event") return unseen("event", id);
    const moves = start !== undefined || end !== undefined || elsewhere !== undefined;
    if (moves && saved.repeats) return `“${saved.title}” repeats. Change its times with update_event instead, which asks about its dates.`;
    const when = moves ? resolveWhen({ start, end, timeZone: elsewhere }, timeZone, saved.when) : undefined;
    if (typeof when === "string") return `“${saved.title}”: ${when}`;
    const who = person && toPerson(person);
    if (who === null) return NOBODY;
    const about = { type: "event" as const, id, version: saved.version, ...(saved.repeats && { repeats: true as const }) };
    const wrong = add(about, saved.title, { title: title?.trim(), when, person: who, location: location?.trim() }, inside, tags);
    if (wrong) return wrong;
  }
  for (const [type, list] of [["task", oldTasks], ["event", oldEvents]] as const) {
    for (const id of list) {
      const saved = item(id);
      if (saved?.type !== type) return unseen(type, id);
      plan.deleted.push({ type, id, version: saved.version, ...(saved.repeats && { repeats: true as const }), ...(saved.repeating && { repeating: saved.repeating }) });
    }
  }
  return plan;
}

/** Waiting changes in the form Claude sends them in. Blocks go by the names Claude knows them by. */
export function describeRework(plan: DashboardRework, person: (id: string | null) => string, nameBlock: (dashboardId: string, id: string) => string) {
  const at = ({ inside }: { inside: PlanPlace }) => ({ inside: typeof inside === "string" ? inside : plan.dashboards[inside].title });
  const words = describeNew(person);
  const changed = (type: Changed["type"]) => plan.changed.filter((each) => each.type === type);
  function describe({ id, changes }: Changed) {
    const { title, assigneeId, person: who, when, inside, edits, ...rest } = changes as {
      title?: string;
      assigneeId?: string | null;
      person?: string;
      when?: Parameters<typeof timesOf>[0];
      inside?: PlanPlace | null;
      edits?: BlockEdit[];
    };
    return { id, title, assignee: assigneeId === undefined ? undefined : person(assigneeId), person: who && person(who), ...(when && timesOf(when)), ...rest, ...(inside === null ? { inside } : inside !== undefined && at({ inside })), edits: edits?.map(({ action, id: block, blocks }) => ({ action, block: block && nameBlock(id, block), ...(action !== "remove" && { text: partsOf(blocks, person) }) })) };
  }
  const deleted = (type: "task" | "event") => plan.deleted.flatMap((each) => (each.type === type ? [each.id] : []));
  return {
    changesTo: plan.id,
    addDashboards: plan.dashboards.map((each) => ({ ...words.dashboard(each), ...at(each) })),
    addTasks: plan.tasks.map((each) => ({ ...words.task(each), ...at(each) })),
    addEvents: plan.events.map((each) => ({ ...words.event(each), ...at(each) })),
    changeDashboards: changed("dashboard").map((each) => {
      const { title, ...rest } = describe(each);
      return { ...rest, name: title };
    }),
    changeTasks: changed("task").map(describe),
    changeEvents: changed("event").map(describe),
    deleteTasks: deleted("task"),
    deleteEvents: deleted("event"),
  };
}

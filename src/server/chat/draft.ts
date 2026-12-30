import "server-only";
import { isLive, settingsOf, type LiveBlock, type LiveType } from "../../lib/live-blocks";
import type { Block } from "../../lib/page";
import { MAX_DASHBOARDS, MAX_ITEMS, type DashboardPlan } from "../data/plans";
import { plainTime } from "../data/items";
import type { Tag } from "../data/tags";
import { fromMarkdownText, toMarkdownText } from "../page/markdown";
import { weekdayOf } from "./prompt";
import type { Call } from "./schemas";
import { resolveWhen } from "./times";

// Turns Claude's draft of a dashboard into exactly what would be saved, and back again when it
// is asked to change one.

type Input = Omit<Extract<Call, { name: "draft_dashboard" }>["input"], "replaces">;
type Parts = NonNullable<Input["dashboards"][number]["text"]>;
type Who = "me" | "other" | "both";
export type Setting = {
  timeZone: string;
  today: string;
  tags: Tag[];
  /** Null if nobody else has joined. */
  toPerson: (who: Who) => string | null;
};

export const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const TYPES = { tasks: "taskList", calendar: "calendar", dashboards: "subDashboards" } as const;
export const NOBODY = "Nobody else has joined this household yet.";

/** Claude's words for one piece of a draft, turned into what is saved. A string is what is wrong with it. */
export function createReader({ timeZone, today, tags, toPerson }: Setting, written: string[]) {
  // One spelling for each tag: the one it has, or the first used here.
  const all = [...tags.map((tag) => tag.name), ...written];
  const spelled = (name: string) => (all.find((other) => same(other, name)) ?? name).trim();
  const tagsOf = (given: string[] = []) => {
    const names = given.map(spelled);
    return names.filter((name, i) => names.findIndex((other) => same(other, name)) === i);
  };
  const hidden = (title: string) => `“${title}”: an item for the other person, or for both, can't be in a private dashboard.`;

  function pageOf(parts: Parts): Block[] | string {
    const page: Block[] = [];
    for (const part of parts) {
      if (part.type === "text") {
        page.push(...fromMarkdownText(part.markdown));
        continue;
      }
      const { type, ...settings } = part;
      const who: string | null = "person" in settings && settings.person ? toPerson(settings.person) : "";
      if (who === null) return NOBODY;
      const tag = "tag" in settings && settings.tag ? spelled(settings.tag) : "";
      // The tag stays a name until it is saved, because it may not exist yet.
      const props = { ...settingsOf(TYPES[type], { ...settings, person: who, tag: "" }), ...(tag && { tag }) };
      page.push({ id: crypto.randomUUID(), type: TYPES[type], props, children: [] } as unknown as Block);
    }
    return page;
  }

  const passed = (title: string, dueDate: string | null) =>
    dueDate !== null && dueDate < today ? `“${title}” is due ${dueDate}, which has passed. Today is ${today}.` : null;

  const wrongTime = (title: string, dueTime: string | null | undefined, hasDate: boolean) => {
    if (!dueTime) return null;
    if (!plainTime.safeParse(dueTime).success) return `“${title}”: a dueTime is HH:MM, 24-hour, such as 17:00.`;
    return hasDate ? null : `“${title}” has a dueTime, so it needs a dueDate too.`;
  };

  type Visibility = Input["visibility"];
  function taskOf({ title, dueDate: due, dueTime, priority = "normal", assignee, repeats, notes = "", tags }: NonNullable<Input["tasks"]>[number], visibility: Visibility) {
    const dueDate = due ?? null;
    const wrong = passed(title, dueDate) ?? wrongTime(title, dueTime, dueDate !== null);
    if (wrong) return wrong;
    if (repeats && !dueDate) return `“${title}” repeats, so it needs a dueDate: the first one.`;
    const assigneeId = assignee ? toPerson(assignee) : null;
    if (assignee && !assigneeId) return NOBODY;
    if (visibility === "private" && assignee && assignee !== "me") return hidden(title);
    return { title: title.trim(), dueDate, ...(dueTime && { dueTime }), priority, assigneeId, ...(repeats && { repeats }), page: fromMarkdownText(notes), tags: tagsOf(tags) };
  }
  function eventOf(event: NonNullable<Input["events"]>[number], visibility: Visibility) {
    const { title, start, end, timeZone: elsewhere, person, location = "", repeats = null, notes = "", tags } = event;
    const when = resolveWhen({ start, end, timeZone: elsewhere }, timeZone);
    if (typeof when === "string") return `“${title}”: ${when}`;
    if ((when.allDay ? when.endDate : when.end.slice(0, 10)) < today) return `“${title}” is over already. Today is ${today}.`;
    const who = toPerson(person);
    if (!who) return NOBODY;
    if (visibility === "private" && person !== "me") return hidden(title);
    return { title: title.trim(), when, person: who, location: location.trim(), repeats, page: fromMarkdownText(notes), tags: tagsOf(tags) };
  }
  return { tagsOf, pageOf, passed, wrongTime, taskOf, eventOf };
}

/** The whole draft, or what is wrong with it in words Claude can act on. */
export function toPlan(input: Input, setting: Setting): DashboardPlan | string {
  const { visibility } = input;
  const [tasks, events] = [input.tasks ?? [], input.events ?? []];
  const names = input.dashboards.map(({ name }) => name);
  if (names.length === 0 || names.length > MAX_DASHBOARDS) return `A draft has 1 to ${MAX_DASHBOARDS} dashboards.`;
  if (tasks.length + events.length > MAX_ITEMS) {
    return `A draft can hold ${MAX_ITEMS} tasks and events together, and this has ${tasks.length + events.length}. Combine some, or draft the first part and say so.`;
  }
  const twice = names.find((name, i) => names.findIndex((other) => same(other, name)) !== i);
  if (twice) return `Two dashboards are called “${twice}”. Give each its own name.`;

  const read = createReader(setting, [...input.dashboards, ...tasks, ...events].flatMap((each) => each.tags ?? []));
  const missing = (title: string, name: string) => `“${title}” is in “${name}”, which isn't in this draft above it.`;

  const plan: DashboardPlan = { visibility, dashboards: [], tasks: [], events: [] };
  for (const [i, { name, icon, goal = "", inside, text = [], tags }] of input.dashboards.entries()) {
    if (i === 0 && inside !== undefined) return "The first dashboard is the main one, so it isn't inside another. Leave out its inside.";
    const parent = i === 0 ? null : inside === undefined ? 0 : names.slice(0, i).findIndex((other) => same(other, inside));
    if (parent === -1) return missing(name, inside!);
    const page = read.pageOf(text);
    if (typeof page === "string") return page;
    plan.dashboards.push({ title: name.trim(), icon, goal: goal.trim(), inside: parent, page, tags: read.tagsOf(tags) });
  }

  const placeOf = (inside?: string) => (inside === undefined ? 0 : names.findIndex((name) => same(name, inside)));
  for (const each of tasks) {
    const place = placeOf(each.inside);
    if (place === -1) return missing(each.title, each.inside!);
    const task = read.taskOf(each, visibility);
    if (typeof task === "string") return task;
    plan.tasks.push({ ...task, inside: place });
  }
  for (const each of events) {
    const place = placeOf(each.inside);
    if (place === -1) return missing(each.title, each.inside!);
    const event = read.eventOf(each, visibility);
    if (typeof event === "string") return event;
    plan.events.push({ ...event, inside: place });
  }
  return plan;
}

type When = DashboardPlan["events"][number]["when"];
/** Every date with its weekday, so that Claude can see a slip and say the right day. */
export const planDays = (items: { title: string; dueDate?: string | null; dueTime?: string; when?: When }[]): string[] =>
  items
    .flatMap(({ title, dueDate, dueTime, when }) => {
      const at = when ? (when.allDay ? when.startDate : when.start) : dueDate && dueTime ? `${dueDate}T${dueTime}` : dueDate;
      return at ? [[at, title]] : [];
    })
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([at, title]) => `${weekdayOf(at.slice(0, 10))} ${at}: ${title}`);

const NAMES: Record<LiveType, string> = { taskList: "tasks", calendar: "calendar", subDashboards: "dashboards", linkedItems: "links" };
type Person = (id: string | null) => string;

/** A live block in the form Claude sends one. `tagName` is for saved ones, which hold an ID. */
export const describeLive = ({ type, props }: LiveBlock, person: Person, tagName = (tag: string) => tag) => ({
  type: NAMES[type],
  ...Object.fromEntries(
    Object.entries(props)
      .map(([name, value]) => [name, value && name === "person" ? person(String(value)) : value && name === "tag" ? tagName(String(value)) : value])
      .filter(([, value]) => value !== ""),
  ),
});

const textOf = (page: Block[]) => (page.length > 0 ? toMarkdownText(page).trimEnd() : undefined);
/** A page as the parts Claude sends: text, with live blocks in between. */
export function partsOf(page: Block[], person: Person) {
  const found: ({ page: Block[] } | ReturnType<typeof describeLive>)[] = [];
  for (const block of page) {
    const last = found.at(-1);
    if (isLive(block)) found.push(describeLive(block as LiveBlock, person));
    else if (last && "page" in last) (last.page as Block[]).push(block);
    else found.push({ page: [block] });
  }
  return found.map((part) => ("page" in part ? { type: "text", markdown: textOf(part.page as Block[]) } : part));
}
export const timesOf = (when: When) =>
  when.allDay ? { start: when.startDate, end: when.endDate } : { start: when.start, end: when.end, timeZone: when.timeZone };

type Drafted<Part extends "dashboards" | "tasks" | "events"> = Omit<DashboardPlan[Part][number], "inside">;
/** New items in the form Claude sends them. */
export const describeNew = (person: Person) => ({
  dashboard: ({ title, icon, goal, page, tags }: Drafted<"dashboards">) => ({ name: title, icon, goal, tags, text: partsOf(page, person) }),
  task: ({ title, dueDate, dueTime, priority, assigneeId, repeats, page, tags }: Drafted<"tasks">) => ({
    title,
    dueDate: dueDate ?? undefined,
    dueTime,
    priority,
    assignee: assigneeId ? person(assigneeId) : undefined,
    repeats,
    notes: textOf(page),
    tags,
  }),
  event: ({ title, when, person: who, location, repeats, page, tags }: Drafted<"events">) => ({
    title,
    ...timesOf(when),
    person: person(who),
    location,
    repeats: repeats ?? undefined,
    notes: textOf(page),
    tags,
  }),
});

/** A waiting draft in the form Claude sends one in, made from what would be saved. */
export function describePlan({ visibility, dashboards, tasks, events }: DashboardPlan, person: Person) {
  const at = (inside: number | null) => ({ inside: inside === null ? undefined : dashboards[inside].title });
  const words = describeNew(person);
  return {
    visibility,
    dashboards: dashboards.map((each) => ({ ...words.dashboard(each), ...at(each.inside) })),
    tasks: tasks.map((each) => ({ ...words.task(each), ...at(each.inside) })),
    events: events.map((each) => ({ ...words.event(each), ...at(each.inside) })),
  };
}

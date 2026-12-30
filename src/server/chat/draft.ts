import "server-only";
import { isLive, settingsOf, type LiveType } from "../../lib/live-blocks";
import type { Block } from "../../lib/page";
import { MAX_DASHBOARDS, MAX_ITEMS, type DashboardPlan } from "../data/plans";
import type { Tag } from "../data/tags";
import { fromMarkdownText, toMarkdownText } from "../page/markdown";
import { weekdayOf } from "./prompt";
import type { Call } from "./schemas";
import { resolveWhen } from "./times";

// Turns Claude's draft of a dashboard into exactly what would be saved, and back again when it
// is asked to change one.

type Input = Omit<Extract<Call, { name: "draft_dashboard" }>["input"], "replaces">;
type Who = "me" | "other" | "both";
type Setting = {
  timeZone: string;
  today: string;
  tags: Tag[];
  /** Null if nobody else has joined. */
  toPerson: (who: Who) => string | null;
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const TYPES = { tasks: "taskList", calendar: "calendar", dashboards: "subDashboards" } as const;
const NOBODY = "Nobody else has joined this household yet.";

/** The whole draft, or what is wrong with it in words Claude can act on. */
export function toPlan(input: Input, { timeZone, today, tags, toPerson }: Setting): DashboardPlan | string {
  const { visibility } = input;
  const [tasks, events] = [input.tasks ?? [], input.events ?? []];
  const names = input.dashboards.map(({ name }) => name);
  if (names.length === 0 || names.length > MAX_DASHBOARDS) return `A draft has 1 to ${MAX_DASHBOARDS} dashboards.`;
  if (tasks.length + events.length > MAX_ITEMS) {
    return `A draft can hold ${MAX_ITEMS} tasks and events together, and this has ${tasks.length + events.length}. Combine some, or draft the first part and say so.`;
  }
  const twice = names.find((name, i) => names.findIndex((other) => same(other, name)) !== i);
  if (twice) return `Two dashboards are called “${twice}”. Give each its own name.`;

  // One spelling for each tag: the one it has, or the first used here.
  const written = [...tags.map((tag) => tag.name), ...[...input.dashboards, ...tasks, ...events].flatMap((each) => each.tags ?? [])];
  const spelled = (name: string) => (written.find((other) => same(other, name)) ?? name).trim();
  const tagsOf = (given: string[] = []) => {
    const all = given.map(spelled);
    return all.filter((name, i) => all.findIndex((other) => same(other, name)) === i);
  };
  const missing = (title: string, name: string) => `“${title}” is in “${name}”, which isn't in this draft above it.`;

  const plan: DashboardPlan = { visibility, dashboards: [], tasks: [], events: [] };
  for (const [i, { name, icon, goal = "", inside, text = [], tags: given }] of input.dashboards.entries()) {
    if (i === 0 && inside !== undefined) return "The first dashboard is the main one, so it isn't inside another. Leave out its inside.";
    const parent = i === 0 ? null : inside === undefined ? 0 : names.slice(0, i).findIndex((other) => same(other, inside));
    if (parent === -1) return missing(name, inside!);
    const page: Block[] = [];
    for (const part of text) {
      if (part.type === "text") {
        page.push(...fromMarkdownText(part.markdown));
        continue;
      }
      const { type, ...settings } = part;
      const who = "person" in settings && settings.person ? toPerson(settings.person) : "";
      if (who === null) return NOBODY;
      const tag = "tag" in settings && settings.tag ? spelled(settings.tag) : "";
      // The tag stays a name until it is saved, because it may not exist yet.
      const props = { ...settingsOf(TYPES[type], { ...settings, person: who, tag: "" }), ...(tag && { tag }) };
      page.push({ id: crypto.randomUUID(), type: TYPES[type], props, children: [] } as unknown as Block);
    }
    plan.dashboards.push({ title: name.trim(), icon, goal: goal.trim(), inside: parent, page, tags: tagsOf(given) });
  }

  const placeOf = (inside?: string) => (inside === undefined ? 0 : names.findIndex((name) => same(name, inside)));
  const hidden = (title: string) => `“${title}”: an item for the other person, or for both, can't be in a private draft.`;
  for (const { title, inside, dueDate = null, priority = "normal", assignee, notes = "", tags: given } of tasks) {
    const place = placeOf(inside);
    if (place === -1) return missing(title, inside!);
    if (dueDate !== null && dueDate < today) return `“${title}” is due ${dueDate}, which has passed. Today is ${today}.`;
    const assigneeId = assignee ? toPerson(assignee) : null;
    if (assignee && !assigneeId) return NOBODY;
    if (visibility === "private" && assignee && assignee !== "me") return hidden(title);
    plan.tasks.push({ title: title.trim(), inside: place, dueDate, priority, assigneeId, page: fromMarkdownText(notes), tags: tagsOf(given) });
  }
  for (const { title, inside, start, end, timeZone: elsewhere, person, location = "", repeats = null, notes = "", tags: given } of events) {
    const place = placeOf(inside);
    if (place === -1) return missing(title, inside!);
    const when = resolveWhen({ start, end, timeZone: elsewhere }, timeZone);
    if (typeof when === "string") return `“${title}”: ${when}`;
    if ((when.allDay ? when.endDate : when.end.slice(0, 10)) < today) return `“${title}” is over already. Today is ${today}.`;
    const who = toPerson(person);
    if (!who) return NOBODY;
    if (visibility === "private" && person !== "me") return hidden(title);
    plan.events.push({ title: title.trim(), inside: place, when, person: who, location: location.trim(), repeats, page: fromMarkdownText(notes), tags: tagsOf(given) });
  }
  return plan;
}

/** Every date with its weekday, so that Claude can see a slip and say the right day. */
export const planDays = ({ tasks, events }: DashboardPlan): string[] =>
  [
    ...tasks.flatMap(({ dueDate, title }) => (dueDate ? [[dueDate, title]] : [])),
    ...events.map(({ when, title }) => [when.allDay ? when.startDate : when.start, title]),
  ]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([at, title]) => `${weekdayOf(at.slice(0, 10))} ${at}: ${title}`);

const NAMES = Object.fromEntries(Object.entries(TYPES).map(([name, type]) => [type, name])) as Partial<Record<LiveType, string>>;

/** A waiting draft in the form Claude sends one in, made from what would be saved. */
export function describePlan({ visibility, dashboards, tasks, events }: DashboardPlan, person: (id: string | null) => string) {
  const text = (page: Block[]) => (page.length > 0 ? toMarkdownText(page).trimEnd() : undefined);
  const parts = (page: Block[]) => {
    const found: ({ type: "text"; page: Block[] } | { type?: string })[] = [];
    for (const block of page) {
      const last = found.at(-1);
      if (isLive(block)) {
        const given = Object.entries(block.props).map(([name, value]) => [name, name === "person" && value ? person(String(value)) : value]);
        found.push({ type: NAMES[block.type], ...Object.fromEntries(given.filter(([, value]) => value !== "")) });
      } else if (last && "page" in last) last.page.push(block);
      else found.push({ type: "text", page: [block] });
    }
    return found.map((part) => ("page" in part ? { type: "text", markdown: text(part.page) } : part));
  };
  const at = (inside: number | null) => (inside === null ? undefined : dashboards[inside].title);
  const times = (when: DashboardPlan["events"][number]["when"]) =>
    when.allDay ? { start: when.startDate, end: when.endDate } : { start: when.start, end: when.end, timeZone: when.timeZone };
  return {
    visibility,
    dashboards: dashboards.map(({ title, inside, page, ...rest }) => ({ name: title, ...rest, inside: at(inside), text: parts(page) })),
    tasks: tasks.map(({ inside, dueDate, assigneeId, page, ...rest }) => ({
      ...rest,
      dueDate: dueDate ?? undefined,
      inside: at(inside),
      assignee: assigneeId ? person(assigneeId) : undefined,
      notes: text(page),
    })),
    events: events.map(({ inside, when, person: who, page, repeats, ...rest }) => ({
      ...rest,
      ...times(when),
      inside: at(inside),
      person: person(who),
      repeats: repeats ?? undefined,
      notes: text(page),
    })),
  };
}

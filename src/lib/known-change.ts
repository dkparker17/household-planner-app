import type { Confirmation, EventChanges, NewEvent, NewNote, NewTask, NoteChanges, TaskChanges, Which } from "@/server/data";
import { DASHBOARD_ICONS } from "./dashboard-icons";
import { isLive, LIVE } from "./live-blocks";
import type { Block, BlockEdit } from "./page";
import { REPEATS, type Repeats, type TaskRepeats } from "./repeats";

// A page left open during an update can be sent cards made by newer code. It may only offer to
// approve what it can fully describe, so a card with anything unfamiliar in it isn't shown.
// TypeScript requires every field here: before adding one, word it in `describeHeld`.

type AnyHeld = Confirmation["changes"][number];
type HeldPlan = Extract<AnyHeld, { action: "build" }>;
type HeldRework = Extract<AnyHeld, { action: "rework" }>;
type Held = Exclude<AnyHeld, HeldPlan | HeldRework>;
type KeysOf<T> = T extends unknown ? keyof T : never;
type Fields<T> = Record<KeysOf<T>, true>;
/** Claude places items only as part of a new or reworked dashboard, which is worded in `plan-words.ts`. */
type NotYet<T> = Omit<Fields<T>, "dashboardId">;

const CHANGES: { [Action in Held["action"]]: Fields<Extract<Held, { action: Action }>> } = {
  create: { type: true, action: true, title: true, input: true, newTags: true },
  update: { type: true, action: true, title: true, id: true, version: true, changes: true, newTags: true, resets: true, dates: true, about: true, repeating: true },
  complete: { type: true, action: true, title: true, id: true, completed: true },
  delete: { type: true, action: true, title: true, id: true, dates: true, about: true, repeating: true },
  tag: { type: true, action: true, title: true, id: true, newTags: true, dates: true, about: true },
};

const TASK: NotYet<NewTask | TaskChanges> = {
  title: true,
  page: true,
  edits: true,
  dueDate: true,
  dueTime: true,
  priority: true,
  assigneeId: true,
  visibility: true,
  tagIds: true,
  repeats: true,
};
const EVENT: NotYet<NewEvent | EventChanges> = {
  title: true,
  page: true,
  edits: true,
  location: true,
  person: true,
  visibility: true,
  tagIds: true,
  when: true,
  repeats: true,
};
const NOTE: Fields<NewNote | NoteChanges> = { title: true, page: true, edits: true, visibility: true, tagIds: true };
const REPEATING: Fields<Repeats> = { every: true, until: true };
const TASK_REPEATING: Fields<TaskRepeats> = { ...REPEATING, interval: true };
const DATES: Fields<Which> = { scope: true, date: true, reset: true };
const WHEN: Fields<NewEvent["when"]> = {
  allDay: true,
  start: true,
  end: true,
  timeZone: true,
  startDate: true,
  endDate: true,
};
const TEXT_BLOCKS: Record<Exclude<Block["type"], keyof typeof LIVE>, true> = {
  paragraph: true,
  heading: true,
  quote: true,
  bulletListItem: true,
  numberedListItem: true,
  checkListItem: true,
  codeBlock: true,
  table: true,
  divider: true,
};
const KNOWN_BLOCKS = [...Object.keys(TEXT_BLOCKS), ...Object.keys(LIVE)];
const VALUES: Record<Held["type"], Record<string, true>> = { task: TASK, event: EVENT, note: NOTE };

const onlyHas = (value: unknown, fields: Record<string, true> | undefined) =>
  typeof value === "object" &&
  value !== null &&
  fields !== undefined &&
  Object.keys(value).every((name) => Object.hasOwn(fields, name));

const isKnownRepeat = (value: unknown, type: Held["type"] = "event") =>
  value === undefined || value === null || (onlyHas(value, type === "task" ? TASK_REPEATING : REPEATING) && REPEATS.includes((value as Repeats).every));

/** Whether this page can say which dates of a repeating event it is for. */
const hasKnownDates = (change: Held) =>
  !("dates" in change) ||
  change.dates === undefined ||
  (onlyHas(change.dates, DATES) && ["one", "all"].includes(change.dates.scope) && isKnownRepeat(change.about?.repeats));

type Plan = HeldPlan["plan"];
const BUILD: Fields<HeldPlan> = { type: true, action: true, title: true, plan: true };
const PLAN: Fields<Plan> = { visibility: true, dashboards: true, tasks: true, events: true };
const PLANNED: { [Part in "dashboards" | "tasks" | "events"]: Fields<Plan[Part][number]> } = {
  dashboards: { title: true, icon: true, goal: true, inside: true, page: true, tags: true },
  tasks: { title: true, inside: true, dueDate: true, dueTime: true, priority: true, assigneeId: true, repeats: true, page: true, tags: true },
  events: { title: true, inside: true, when: true, person: true, location: true, repeats: true, page: true, tags: true },
};

/** Live blocks are worded one setting at a time, so a new kind or setting counts as unfamiliar. */
const isKnownBlock = (block: Block): boolean =>
  KNOWN_BLOCKS.includes(block.type) &&
  block.children.every(isKnownBlock) &&
  (!isLive(block) || onlyHas(block.props, Object.fromEntries(Object.keys(LIVE[block.type]).map((name) => [name, true]))));

function isKnownPlan(change: HeldPlan): boolean {
  const { plan } = change;
  if (change.type !== "dashboard" || !onlyHas(change, BUILD) || !onlyHas(plan, PLAN)) return false;
  return areKnownParts(plan);
}

/** New items. In changes to a saved dashboard, each also says who can see it. */
function areKnownParts(plan: Plan | Rework): boolean {
  return (["dashboards", "tasks", "events"] as const).every((part) =>
    plan[part].every(
      (each) =>
        onlyHas(each, { ...PLANNED[part], ...("changed" in plan && { visibility: true }) }) &&
        each.page.every(isKnownBlock) &&
        (!("icon" in each) || DASHBOARD_ICONS.includes(each.icon)) &&
        (!("when" in each) || onlyHas(each.when, WHEN)) &&
        (!("repeats" in each) || isKnownRepeat(each.repeats, part === "tasks" ? "task" : "event")),
    ),
  );
}

type Rework = HeldRework["plan"];
const REWORK: Fields<HeldRework> = { type: true, action: true, title: true, names: true, plan: true };
const REWORKED: Fields<Rework> = { id: true, dashboards: true, tasks: true, events: true, changed: true, deleted: true };
const CHANGED: Fields<Rework["changed"][number]> = { type: true, id: true, version: true, changes: true, repeats: true, repeating: true, removes: true };
const DELETED: Fields<Rework["deleted"][number]> = { type: true, id: true, version: true, repeats: true, repeating: true };
/** What can change about an item that exists. */
const REWORKABLE: Record<Rework["changed"][number]["type"], Record<string, true>> = {
  dashboard: { title: true, icon: true, goal: true, inside: true, tags: true, edits: true },
  task: { title: true, dueDate: true, dueTime: true, priority: true, assigneeId: true, repeats: true, inside: true, tags: true },
  event: { title: true, when: true, person: true, location: true, inside: true, tags: true },
};

function isKnownRework(change: HeldRework): boolean {
  const { plan } = change;
  if (change.type !== "dashboard" || !onlyHas(change, REWORK) || !onlyHas(plan, REWORKED)) return false;
  return (
    areKnownParts(plan) &&
    plan.deleted.every((each) => onlyHas(each, DELETED) && (each.type === "task" || each.type === "event")) &&
    plan.changed.every(({ type, changes, ...rest }) => {
      const { edits = [], when, repeats } = changes as { edits?: BlockEdit[]; when?: unknown; repeats?: unknown };
      return (
        onlyHas({ type, changes, ...rest }, CHANGED) &&
        Object.hasOwn(REWORKABLE, type) &&
        onlyHas(changes, REWORKABLE[type]) &&
        (when === undefined || onlyHas(when, WHEN)) &&
        isKnownRepeat(repeats, "task") &&
        edits.every(({ action, blocks }) => ["replace", "insert_after", "remove"].includes(action) && blocks.every(isKnownBlock))
      );
    })
  );
}

/** Whether this page knows every part of a change, and so can say exactly what approving it does. */
export function isKnownChange(change: AnyHeld): boolean {
  if (change.action === "build") return isKnownPlan(change);
  if (change.action === "rework") return isKnownRework(change);
  if (!Object.hasOwn(VALUES, change.type) || !Object.hasOwn(CHANGES, change.action)) return false;
  if (!onlyHas(change, CHANGES[change.action])) return false;
  if (!hasKnownDates(change)) return false;
  if (change.action !== "create" && change.action !== "update") return true;
  const values: Record<string, unknown> = change.action === "create" ? change.input : change.changes;
  return onlyHas(values, VALUES[change.type]) && isKnownRepeat(values.repeats, change.type) && (values.when === undefined || onlyHas(values.when, WHEN));
}

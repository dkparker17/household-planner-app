import type { DashboardSummary, EventSummary, TaskSummary } from "@/server/data";
import { eventDays } from "./calendar";
import { addDays, byDue } from "./dates";
import { liveIn, showsAll, type Settings } from "./live-blocks";
import type { Block } from "./page";
import { repeatDates } from "./repeats";
import { hasAnyTag, inView } from "./today";

type Placed = Pick<DashboardSummary, "id" | "parentId">;

/** Dashboards at the top level. One whose parent isn't in the list counts too, so nothing disappears. */
export const topLevel = <T extends Placed>(list: T[]) =>
  list.filter(({ parentId }) => !list.some((other) => other.id === parentId));

/** Each dashboard followed by the ones inside it, with how deep it is. Keeps the order of the list. */
export function asTree<T extends Placed>(list: T[]): { dashboard: T; depth: number }[] {
  const from = (dashboard: T, depth: number): { dashboard: T; depth: number }[] => [
    { dashboard, depth },
    ...list.filter((other) => other.parentId === dashboard.id).flatMap((other) => from(other, depth + 1)),
  ];
  return topLevel(list).flatMap((dashboard) => from(dashboard, 0));
}

/** This dashboard and all those inside it, which it can't be put in. */
export function withInside<T extends Placed>(list: T[], id: string): Set<string> {
  const found = new Set([id]);
  for (const at of found) for (const each of list) if (each.parentId === at) found.add(each.id);
  return found;
}

/** Open tasks by date, undated ones last. Finished ones with the latest first. */
export function splitTasks(tasks: TaskSummary[]): { open: TaskSummary[]; done: TaskSummary[] } {
  return {
    open: tasks.filter((task) => !task.completedAt).sort(byDue),
    done: tasks.filter((task) => task.completedAt).sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)),
  };
}

/** The day an event counts for in a list: when it starts, or the next date of one that repeats. */
function dayInList(event: EventSummary, today: string): string {
  const { first } = eventDays(event);
  // Every rule falls on some date within a year.
  return (event.repeats && repeatDates(event.repeats, first, { from: today, to: addDays(today, 366) })[0]) || first;
}

/** By day, with all-day events before the day's timed ones. The device sorts, because a day depends on its time zone. */
function byStart(events: EventSummary[], today: string): EventSummary[] {
  const time = ({ when }: EventSummary) => (when.allDay ? "" : new Date(when.startsAt).toTimeString().slice(0, 5));
  return events
    .map((event) => ({ event, at: `${dayInList(event, today)} ${time(event)}` }))
    .sort((a, b) => a.at.localeCompare(b.at))
    .map(({ event }) => event);
}

/**
 * Events still to come or going on, the next one first, and those that are over, the latest first.
 * A repeating one is over after its last date.
 */
export function splitEvents(events: EventSummary[], today: string): { coming: EventSummary[]; past: EventSummary[] } {
  const isOver = (event: EventSummary) =>
    event.repeats ? event.repeats.until !== null && event.repeats.until < today : eventDays(event).last < today;
  const sorted = byStart(events, today);
  return { coming: sorted.filter((event) => !isOver(event)), past: sorted.filter(isOver).reverse() };
}

/** Open tasks in groups: late ones together, then each day, then those without a date. Expects them by date. */
export function byDueDay(open: TaskSummary[], today: string): { day: "late" | "none" | (string & {}); tasks: TaskSummary[] }[] {
  const groups = new Map<string, TaskSummary[]>();
  for (const task of open) {
    const day = !task.dueDate ? "none" : task.dueDate < today ? "late" : task.dueDate;
    groups.set(day, [...(groups.get(day) ?? []), task]);
  }
  return [...groups].map(([day, tasks]) => ({ day, tasks }));
}

const AHEAD = { today: 0, week: 7, month: 30 };

/** The tasks a task list block shows. Late ones stay in it until they are done, whatever dates it is for. */
export function tasksFor(tasks: TaskSummary[], { tag, person, dates }: Settings<"taskList">, today: string): TaskSummary[] {
  const last = dates === "any" ? null : addDays(today, AHEAD[dates]);
  return tasks.filter(
    (task) =>
      hasAnyTag(task, tag ? [tag] : []) &&
      (!person || inView(task, "mine", person)) &&
      (last === null || (task.dueDate !== null && task.dueDate <= last && (task.completedAt === null || task.dueDate >= today))),
  );
}

/** What a dashboard's text already shows in full, so that it isn't listed twice. */
export function shownInText(page: Block[]) {
  const whole = liveIn(page).filter(showsAll).map(({ type }) => type);
  return { tasks: whole.includes("taskList"), events: whole.includes("calendar"), dashboards: whole.includes("subDashboards") };
}

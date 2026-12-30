import type { DashboardSummary, EventSummary, TaskSummary } from "@/server/data";
import { eventDays } from "./calendar";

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
  const due = (task: TaskSummary) => task.dueDate ?? "9999";
  return {
    open: tasks.filter((task) => !task.completedAt).sort((a, b) => due(a).localeCompare(due(b))),
    done: tasks.filter((task) => task.completedAt).sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)),
  };
}

/** Events still to come or going on, and those that are over. A repeating one is over after its last date. */
export function splitEvents(events: EventSummary[], today: string): { coming: EventSummary[]; past: EventSummary[] } {
  const isOver = (event: EventSummary) =>
    event.repeats ? event.repeats.until !== null && event.repeats.until < today : eventDays(event).last < today;
  return { coming: events.filter((event) => !isOver(event)), past: events.filter(isOver).reverse() };
}

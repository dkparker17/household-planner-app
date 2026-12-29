import type { EventSummary, TaskSummary } from "@/server/data";
import { addDays, localDate } from "./dates";

export type TodayView = "mine" | "everyone";

/**
 * Mine: assigned to me or to both of us, shared and unassigned, or my own private tasks. The other
 * person's private tasks never reach the browser, so neither view can show them.
 */
export function inView(task: TaskSummary, view: TodayView, viewerId: string): boolean {
  if (view === "everyone") return true;
  if (task.visibility === "private") return task.ownerId === viewerId;
  return task.assigneeId === null || task.assigneeId === "both" || task.assigneeId === viewerId;
}

/** The same rule for events. Someone's private event is always for them. */
export const eventInView = (event: Pick<EventSummary, "person">, view: TodayView, viewerId: string) =>
  view === "everyone" || event.person === "both" || event.person === viewerId;

/** Items with any of the chosen tags. With none chosen, everything passes. */
export const hasAnyTag = (item: { tagIds: string[] }, tagIds: string[]) =>
  tagIds.length === 0 || tagIds.some((id) => item.tagIds.includes(id));

export type Section = "overdue" | "today" | "upcoming" | "undated" | "later" | "done";

/** Sorts tasks into the sections of Today. `today` is the date on this device. */
export function groupTasks(tasks: TaskSummary[], today: string): Record<Section, TaskSummary[]> {
  const sections: Record<Section, TaskSummary[]> = {
    overdue: [],
    today: [],
    upcoming: [],
    undated: [],
    later: [],
    done: [],
  };
  const lastUpcomingDay = addDays(today, 7);
  for (const task of tasks) {
    if (task.completedAt) {
      // The server sends two days of finished tasks, because only the device knows its date.
      if (localDate(new Date(task.completedAt)) === today) sections.done.push(task);
    } else if (!task.dueDate) sections.undated.push(task);
    else if (task.dueDate < today) sections.overdue.push(task);
    else if (task.dueDate === today) sections.today.push(task);
    else if (task.dueDate <= lastUpcomingDay) sections.upcoming.push(task);
    else sections.later.push(task);
  }
  return sections;
}

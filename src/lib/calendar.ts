import type { Days, EventSummary, TaskSummary } from "@/server/data";
import { addDays, formatDay, localDate } from "./dates";

// Which day things belong on, and where they go. Days are "YYYY-MM-DD" text, months are their first day.

export const startOfMonth = (day: string) => `${day.slice(0, 8)}01`;

export function addMonths(month: string, months: number): string {
  const date = new Date(`${month}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

const endOfMonth = (month: string) => addDays(addMonths(month, 1), -1);

/** Whole weeks from Sunday to Saturday that cover the month. */
export function monthWeeks(month: string): string[][] {
  const first = addDays(month, -new Date(`${month}T00:00:00Z`).getUTCDay());
  const last = endOfMonth(month);
  const weeks: string[][] = [];
  for (let sunday = first; sunday <= last; sunday = addDays(sunday, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(sunday, i)));
  }
  return weeks;
}

/** The agenda's days. This month it looks 30 days ahead, so the last week isn't nearly empty. */
export function agendaDays(month: string, today: string): Days {
  const end = endOfMonth(month);
  const ahead = addDays(today, 30);
  return { from: month, to: month === startOfMonth(today) && ahead > end ? ahead : end };
}

/** Everything the month grid and the agenda need, so one request serves both. */
export function daysToLoad(month: string, today: string): Days {
  const weeks = monthWeeks(month);
  const lastInGrid = weeks.at(-1)![6];
  const { to } = agendaDays(month, today);
  return { from: weeks[0][0], to: to > lastInGrid ? to : lastInGrid };
}

/** The first and last day an event touches on this device. Ending at midnight doesn't reach the next day. */
export function eventDays({ when }: Pick<EventSummary, "when">): { first: string; last: string } {
  if (when.allDay) return { first: when.startDate, last: when.endDate };
  return { first: localDate(new Date(when.startsAt)), last: localDate(new Date(Date.parse(when.endsAt) - 1)) };
}

export type Entry = { id: string; first: string; last: string } & (
  | { kind: "event"; event: EventSummary }
  | { kind: "task"; task: TaskSummary }
);

const RANK = { several: 0, allDay: 1, timed: 2, task: 3, finished: 4 };
function rank(entry: Entry): number {
  if (entry.kind === "task") return entry.task.completedAt ? RANK.finished : RANK.task;
  if (entry.first !== entry.last) return RANK.several;
  return entry.event.when.allDay ? RANK.allDay : RANK.timed;
}
const startOf = (entry: Entry) =>
  entry.kind === "event" && !entry.event.when.allDay ? entry.event.when.startsAt : entry.first;

/** Events and dated tasks in reading order: several days, all day, by time, then tasks. */
export function toEntries(events: EventSummary[], tasks: TaskSummary[]): Entry[] {
  const entries: Entry[] = [
    ...events.map((event) => ({ kind: "event" as const, id: event.id, event, ...eventDays(event) })),
    ...tasks.flatMap((task) =>
      task.dueDate ? [{ kind: "task" as const, id: task.id, task, first: task.dueDate, last: task.dueDate }] : [],
    ),
  ];
  return entries.sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    if (rank(a) === RANK.several && a.first === b.first) return b.last.localeCompare(a.last); // Longest first.
    return startOf(a).localeCompare(startOf(b));
  });
}

export const onDay = (entries: Entry[], day: string) =>
  entries.filter((entry) => entry.first <= day && entry.last >= day);

/** The open list wins, because it already has any change made a moment ago. */
export function datedTasks(open: TaskSummary[], finished: TaskSummary[]): TaskSummary[] {
  const known = new Set(open.map((task) => task.id));
  return [...open.filter((task) => task.dueDate), ...finished.filter((task) => !known.has(task.id))];
}

export type Placed = { entry: Entry; column: number; span: number; lane: number };

/** Puts a week's entries into lanes without overlaps. What doesn't fit is counted for each day. */
export function placeWeek(entries: Entry[], week: string[], lanes: number): { placed: Placed[]; hidden: number[] } {
  const taken: boolean[][] = [];
  const placed: Placed[] = [];
  const hidden = week.map(() => 0);
  for (const entry of entries) {
    if (entry.last < week[0] || entry.first > week[6]) continue;
    const column = entry.first < week[0] ? 0 : week.indexOf(entry.first);
    const end = entry.last > week[6] ? 6 : week.indexOf(entry.last);
    const columns = Array.from({ length: end - column + 1 }, (_, i) => column + i);
    let lane = 0;
    while (columns.some((c) => taken[lane]?.[c])) lane += 1;
    taken[lane] ??= [];
    for (const c of columns) taken[lane][c] = true;
    if (lane < lanes) placed.push({ entry, column, span: columns.length, lane });
    else for (const c of columns) hidden[c] += 1;
  }
  return { placed, hidden };
}

export function formatMonth(month: string, today: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    month: "long",
    year: month.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
  }).format(new Date(`${month}T00:00:00Z`));
}

/** "2 PM" or "2:30 PM", for the small space in the month view. */
export function shortTime(iso: string): string {
  const at = new Date(iso);
  const minute = at.getMinutes() ? "2-digit" : undefined;
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute }).format(at);
}

/** When an event is, on this device. */
export function eventTime({ when }: Pick<EventSummary, "when">, today: string): string {
  if (when.allDay) {
    const { startDate, endDate } = when;
    return startDate === endDate ? "All day" : `${formatDay(startDate, today)} – ${formatDay(endDate, today)}`;
  }
  const [start, end] = [new Date(when.startsAt), new Date(when.endsAt)];
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  const { first, last } = eventDays({ when });
  if (first === last) {
    // At midnight, a range would add both dates.
    return localDate(end) === first ? time.formatRange(start, end) : `${time.format(start)} – ${time.format(end)}`;
  }
  return `${formatDay(first, today)}, ${time.format(start)} – ${formatDay(localDate(end), today)}, ${time.format(end)}`;
}

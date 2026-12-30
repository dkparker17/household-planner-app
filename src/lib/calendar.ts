import type { Days, EventSummary, EventWhen, TaskSummary } from "@/server/data";
import { addDays, formatDay, localDate } from "./dates";
import type { Repeats } from "./repeats";
import { eventInView, hasAnyTag, inView } from "./today";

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

export type CalendarView = "month" | "week";

/** The seven days from Sunday that include this one. */
export function weekOf(day: string): string[] {
  const sunday = addDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay());
  return Array.from({ length: 7 }, (_, i) => addDays(sunday, i));
}

export type Period = {
  /** Its first day, which also names it. */
  start: string;
  title: string;
  /** The days the agenda lists when there is no room for a grid. */
  agenda: Days;
  load: Days;
};

/** The month or week around a day. */
export function periodOf(view: CalendarView, day: string, today: string): Period {
  if (view === "month") {
    const start = startOfMonth(day);
    return { start, title: formatMonth(start, today), agenda: agendaDays(start, today), load: daysToLoad(start, today) };
  }
  const week = weekOf(day);
  const days = { from: week[0], to: week[6] };
  return { start: week[0], title: formatRange(days, today), agenda: days, load: days };
}

/** A day in the next month or week, or an earlier one. */
export const movePeriod = (view: CalendarView, day: string, by: number) =>
  view === "month" ? addMonths(startOfMonth(day), by) : addDays(day, by * 7);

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

/** One date of a repeating event shares its ID with the others, so a screen tells them apart by date too. */
export const itemKey = ({ id, date }: { id: string; date?: string | null }) => (date ? `${id} ${date}` : id);

/** `key` is unique on screen. The item inside has the ID to open or save. */
export type Entry = { key: string; first: string; last: string } & (
  | { kind: "event"; event: EventSummary }
  | { kind: "task"; task: TaskSummary }
);

const RANK = { several: 0, allDay: 1, timed: 2, task: 3, finished: 4 };
function rank(entry: Entry): number {
  if (entry.kind === "task") return entry.task.completedAt ? RANK.finished : entry.task.dueTime ? RANK.timed : RANK.task;
  if (entry.first !== entry.last) return RANK.several;
  return entry.event.when.allDay ? RANK.allDay : RANK.timed;
}

/** The moment something begins or is due on this device, or null if it only has a day. */
export function momentOf(entry: Entry): string | null {
  const at =
    entry.kind === "event"
      ? entry.event.when.allDay
        ? null
        : entry.event.when.startsAt
      : entry.task.dueTime && `${entry.first}T${entry.task.dueTime}`;
  // Written the same way for both, so they sort together.
  return at && new Date(at).toISOString();
}
const startOf = (entry: Entry) => momentOf(entry) ?? entry.first;

/** Events and dated tasks in reading order: several days, all day, by time, then tasks without one. */
export function toEntries(events: EventSummary[], tasks: TaskSummary[]): Entry[] {
  const entries: Entry[] = [
    ...events.map((event) => ({ kind: "event" as const, key: itemKey(event), event, ...eventDays(event) })),
    ...tasks.flatMap((task) =>
      task.dueDate ? [{ kind: "task" as const, key: task.id, task, first: task.dueDate, last: task.dueDate }] : [],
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

/** Null means everyone. No tags means any. */
export type Filter = { person: string | null; tagIds: string[] };

/**
 * Both filters have to match. A person's items include those for both people and shared
 * tasks nobody has taken, which is the same rule as Mine on Today.
 */
export const matching = (entries: Entry[], { person, tagIds }: Filter) =>
  entries.filter((entry) => {
    if (!hasAnyTag(entry.kind === "event" ? entry.event : entry.task, tagIds)) return false;
    if (person === null) return true;
    return entry.kind === "event" ? eventInView(entry.event, "mine", person) : inView(entry.task, "mine", person);
  });

const DAY = 24 * 60;
/** Shorter events are drawn this tall, in minutes, so their name fits. */
const SHORTEST = 30;

/** In the hours of the week view. Whatever has no time, and events of a day or longer, go above them. */
export const inHours = (entry: Entry) =>
  entry.kind === "task"
    ? entry.task.dueTime !== null
    : !entry.event.when.allDay && Date.parse(entry.event.when.endsAt) - Date.parse(entry.event.when.startsAt) < DAY * 60_000;

export type Block = { entry: Entry; top: number; height: number; column: number; columns: number };

/** Where a day's timed events and tasks go, in minutes from midnight. Those that overlap share the width. */
export function placeHours(entries: Entry[], day: string): Block[] {
  const minuteOf = (iso: string) => {
    const at = new Date(iso);
    const date = localDate(at);
    if (date !== day) return date < day ? 0 : DAY; // It began yesterday, or ends tomorrow.
    return at.getHours() * 60 + at.getMinutes();
  };
  const blocks = onDay(entries, day)
    .flatMap((entry): Block[] => {
      if (!inHours(entry)) return [];
      const start = Math.min(minuteOf(momentOf(entry)!), DAY - SHORTEST);
      // A task is due at one moment, so it is as short as it can be.
      const end = entry.kind === "event" && !entry.event.when.allDay ? minuteOf(entry.event.when.endsAt) : 0;
      const height = Math.max(end - start, SHORTEST);
      return [{ entry, top: start, height, column: 0, columns: 1 }];
    })
    .sort((a, b) => a.top - b.top || b.height - a.height);

  let group: Block[] = []; // Events that touch, directly or through each other.
  let groupEnd = 0;
  const share = () => {
    const columns = Math.max(...group.map((block) => block.column)) + 1;
    for (const block of group) block.columns = columns;
  };
  for (const block of blocks) {
    if (group.length > 0 && block.top >= groupEnd) {
      share();
      group = [];
      groupEnd = 0;
    }
    const busy = group.filter((other) => other.top + other.height > block.top).map((other) => other.column);
    while (busy.includes(block.column)) block.column += 1;
    group.push(block);
    groupEnd = Math.max(groupEnd, block.top + block.height);
  }
  if (group.length > 0) share();
  return blocks;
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

/** "Jan 10 – 16", with the year when it isn't this one. */
function formatRange({ from, to }: Days, today: string): string {
  const thisYear = [from, to].every((day) => day.slice(0, 4) === today.slice(0, 4));
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: thisYear ? undefined : "numeric",
  }).formatRange(new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`));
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

/** An event's day and time on this device, for places that show no day of their own. */
export function dayAndTime(when: EventWhen, today: string): string {
  const { first, last } = eventDays({ when });
  const time = eventTime({ when }, today);
  return first === last ? `${formatDay(first, today)}, ${when.allDay ? "all day" : time}` : time;
}

export const EVERY: Record<Repeats["every"], string> = {
  day: "Every day",
  week: "Every week",
  month: "Every month",
  year: "Every year",
};

/** Only tasks have an interval, such as every 2 weeks. */
type AnyRepeats = Repeats & { interval?: number };
export const everyText = ({ every, interval = 1 }: AnyRepeats) => (interval === 1 ? EVERY[every] : `Every ${interval} ${every}s`);

/** "Every week" or "Every 2 weeks until Mar 3". */
export const repeatText = ({ until, ...rule }: AnyRepeats, today: string) =>
  `${everyText(rule as AnyRepeats)}${until ? ` until ${formatDay(until, today)}` : ""}`;

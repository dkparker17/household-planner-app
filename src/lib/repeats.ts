import type { EventWhen } from "@/server/data";
import { addDays } from "./dates";
import { clockIn, momentIn } from "./time-zone";

// Works out the dates of a repeating event from its first date and its rule. Nothing here is saved.

export const REPEATS = ["day", "week", "month", "year"] as const;
/** `until` is the last day it may fall on, or null if it never ends. */
export type Repeats = { every: (typeof REPEATS)[number]; until: string | null };

/** The last date anything can have. */
export const LAST_DATE = "2100-12-31";

const DAY = 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/** The same day some months later, or the month's last day if it is too short. `wanted` is for a day that is itself shortened. */
function addMonths(day: string, months: number, wanted = Number(day.slice(8))): string {
  const [year, month] = day.split("-").map(Number);
  const lastDate = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(wanted, lastDate))).toISOString().slice(0, 10);
}

/** Always counted from the first date, so January 31 gives February 28 and then March 31. */
function nthDate(every: Repeats["every"], first: string, n: number): string {
  if (every === "day") return addDays(first, n);
  if (every === "week") return addDays(first, n * 7);
  return addMonths(first, every === "month" ? n : n * 12);
}

/** How many times it has surely repeated before this day. Never too many, and at most one too few. */
function repeatsBefore(every: Repeats["every"], first: string, day: string): number {
  const years = Number(day.slice(0, 4)) - Number(first.slice(0, 4));
  const months = years * 12 + Number(day.slice(5, 7)) - Number(first.slice(5, 7));
  const count = { day: daysBetween(first, day), week: Math.floor(daysBetween(first, day) / 7), month: months, year: years };
  return Math.max(0, count[every]);
}

/** The dates it falls on between two days, both included. */
export function repeatDates({ every, until }: Repeats, first: string, { from, to }: { from: string; to: string }): string[] {
  const last = until !== null && until < to ? until : to;
  const dates: string[] = [];
  for (let n = repeatsBefore(every, first, from); ; n += 1) {
    const date = nthDate(every, first, n);
    if (date > last) return dates;
    if (date >= from) dates.push(date);
  }
}

export const isRepeatDate = (repeats: Repeats, first: string, date: string) =>
  repeatDates(repeats, first, { from: date, to: date }).length > 0;

/** A task can also repeat every few days, weeks, months or years. */
export type TaskRepeats = Repeats & { interval: number };
export const MAX_INTERVAL = 99;

/** The day of the month to come back to. Only monthly and yearly rules have one. */
export const repeatDayOf = (every: Repeats["every"], dueDate: string) =>
  every === "month" || every === "year" ? Number(dueDate.slice(8)) : null;

/**
 * When a finished task is due again: the first date after both its due date and today. Null if that
 * is past its last date. `day` is the day of the month it was planned for, so January 31 gives
 * February 28 and then March 31.
 */
export function nextDueDate({ every, interval, until }: TaskRepeats, day: number | null, dueDate: string, today: string): string | null {
  const after = today > dueDate ? today : dueDate;
  const step = (n: number) => {
    const count = n * interval;
    if (every === "day") return addDays(dueDate, count);
    if (every === "week") return addDays(dueDate, count * 7);
    return addMonths(dueDate, every === "month" ? count : count * 12, day ?? undefined);
  };
  let n = Math.max(1, Math.floor(repeatsBefore(every, dueDate, after) / interval));
  while (step(n) <= after) n += 1;
  const next = step(n);
  return next > (until ?? LAST_DATE) ? null : next;
}

/** The day it starts, on the calendar of the place it was planned in. */
export const startDay = (when: EventWhen) =>
  when.allDay ? when.startDate : clockIn(when.startsAt, when.timeZone).slice(0, 10);

/** The event on another date. Its clock time stays the same when the clocks change, so its length may not. */
export function moveTo(when: EventWhen, date: string): EventWhen {
  const by = daysBetween(startDay(when), date);
  if (by === 0) return when;
  if (when.allDay) return { allDay: true, startDate: date, endDate: addDays(when.endDate, by) };
  const { timeZone } = when;
  const move = (iso: string) => {
    const clock = clockIn(iso, timeZone);
    return momentIn(`${addDays(clock.slice(0, 10), by)}${clock.slice(10)}`, timeZone);
  };
  const startsAt = move(when.startsAt);
  let endsAt = move(when.endsAt);
  if (endsAt <= startsAt) {
    // It starts in an hour the clocks skip and ends just after it.
    endsAt = new Date(Date.parse(startsAt) + Date.parse(when.endsAt) - Date.parse(when.startsAt)).toISOString();
  }
  return { allDay: false, startsAt, endsAt, timeZone };
}

/** How many days it lasts by the clock, so a day when the clocks change counts as one. */
export function lengthInDays(when: EventWhen): number {
  if (when.allDay) return daysBetween(when.startDate, when.endDate) + 1;
  const clock = (iso: string) => Date.parse(`${clockIn(iso, when.timeZone)}Z`);
  return (clock(when.endsAt) - clock(when.startsAt)) / DAY;
}

const SHORTEST_GAP: Record<Repeats["every"], number> = { day: 1, week: 7, month: 28, year: 365 };
/** Whether each one is over before the next begins. */
export const fitsBetween = (when: EventWhen, every: Repeats["every"]) => lengthInDays(when) <= SHORTEST_GAP[every];

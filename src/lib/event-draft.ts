import type { EventWhen, NewEvent, PlannerEvent } from "@/server/data";
import { localDate } from "./dates";
import { clockIn, deviceTimeZone, isTimeZone } from "./time-zone";

/** Clock times on this device, such as "2027-01-14T14:00". An all-day event only uses the dates. */
export type EventTimes = { allDay: boolean; start: string; end: string };

/** The parts of an event a person can edit. */
export type EventDraft = Pick<
  PlannerEvent,
  "title" | "page" | "location" | "person" | "visibility" | "tagIds" | "repeats" | "dashboardId"
> & { when: EventTimes };

const HOUR = 3_600_000;

/** Moves a clock time without any time zone, so daylight saving can't stretch an event. */
function shift(clock: string, by: number): string {
  return new Date(Date.parse(`${clock}Z`) + by).toISOString().slice(0, 16);
}

/** One hour, at the hour given. Otherwise at 9 AM or, today, at the next full hour. */
export function newTimes(day: string | null, now: Date, hour?: number): EventTimes {
  const today = localDate(now);
  const at = (date: string, hours: number) => `${date}T${String(hours).padStart(2, "0")}:00`;
  const start =
    day && hour !== undefined
      ? at(day, hour)
      : day && day !== today
        ? at(day, 9)
        : shift(at(today, now.getHours()), HOUR);
  return { allDay: false, start, end: shift(start, HOUR) };
}

/** Moving the start keeps the length. */
export function moveStart(times: EventTimes, start: string): EventTimes {
  const by = Date.parse(`${start}Z`) - Date.parse(`${times.start}Z`);
  // Not a number while a field is empty.
  return Number.isNaN(by) || !times.end ? { ...times, start } : { ...times, start, end: shift(times.end, by) };
}

export function toTimes(when: EventWhen): EventTimes {
  if (when.allDay) return { allDay: true, start: `${when.startDate}T09:00`, end: `${when.endDate}T10:00` };
  return { allDay: false, start: clockIn(when.startsAt), end: clockIn(when.endsAt) };
}

/**
 * What to save. An event planned in another time zone keeps that zone: the times typed
 * here are turned into its own clock, so they mean the same moments.
 */
export function toWhen({ allDay, start, end }: EventTimes, before?: EventWhen): NewEvent["when"] {
  if (allDay) return { allDay, startDate: start.slice(0, 10), endDate: end.slice(0, 10) };
  const here = deviceTimeZone();
  const timeZone = before && !before.allDay && isTimeZone(before.timeZone) ? before.timeZone : here;
  if (timeZone === here) return { allDay, start, end, timeZone };
  const there = (clock: string) => clockIn(new Date(clock).toISOString(), timeZone);
  return { allDay, start: there(start), end: there(end), timeZone };
}

export function toEventDraft(event: PlannerEvent): EventDraft {
  const { title, page, location, person, visibility, tagIds, repeats, dashboardId } = event;
  return { title, page, location, person, visibility, tagIds, repeats, dashboardId, when: toTimes(event.when) };
}

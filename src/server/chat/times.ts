import "server-only";
import { clockIn, isTimeZone, momentIn } from "../../lib/time-zone";
import type { EventWhen, NewEvent } from "../data/events";

// Claude reads and writes clock times in the person's own time zone. Events keep the zone
// they were planned in.

type Given = { start?: string; end?: string; timeZone?: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const HOUR = 3_600_000;
/** No time zone on purpose, so daylight saving can't stretch an event. */
const read = (value: string) => Date.parse(DATE.test(value) ? `${value}T00:00Z` : `${value}Z`);
/** False for a day that doesn't exist, which JavaScript would quietly move to the next month. */
const isReal = (value: string) => {
  const at = read(value);
  return !Number.isNaN(at) && write(at, DATE.test(value)) === value;
};
const write = (at: number, allDay: boolean) => new Date(at).toISOString().slice(0, allDay ? 10 : 16);

/** An event's times as Claude sees them. */
export function describeWhen(when: EventWhen, zone: string) {
  if (when.allDay) return { allDay: true, start: when.startDate, end: when.endDate };
  return {
    allDay: false,
    start: clockIn(when.startsAt, zone),
    end: clockIn(when.endsAt, zone),
    ...(when.timeZone !== zone && { plannedInTimeZone: when.timeZone }),
  };
}

/** The first and last day an event touches in this time zone. */
export function daysOf(when: EventWhen, zone: string): { first: string; last: string } {
  if (when.allDay) return { first: when.startDate, last: when.endDate };
  // An event that ends at midnight doesn't touch the next day.
  const end = new Date(Date.parse(when.endsAt) - 1).toISOString();
  return { first: clockIn(when.startsAt, zone).slice(0, 10), last: clockIn(end, zone).slice(0, 10) };
}

/**
 * Works out when an event is from what Claude gave. `before` is the event being changed, and
 * fills in the rest. Returns words for Claude if it doesn't make sense.
 */
export function resolveWhen(given: Given, zone: string, before?: EventWhen): NewEvent["when"] | string {
  const typedIn = given.timeZone ?? zone;
  if (!isTimeZone(typedIn)) return "That time zone isn't known. Use a name such as Asia/Tokyo.";
  const was = before && describeWhen(before, typedIn);
  const start = given.start ?? was?.start;
  if (!start) return "Say when it starts.";
  for (const value of [start, given.end]) {
    if (value !== undefined && !((DATE.test(value) || CLOCK.test(value)) && isReal(value))) {
      return "Give start and end as YYYY-MM-DDTHH:MM, or both as YYYY-MM-DD for an all-day event. The date has to exist.";
    }
  }
  const allDay = DATE.test(start);
  if (given.end !== undefined && DATE.test(given.end) !== allDay) {
    return "Give start and end in the same form: both with a time, or both without.";
  }
  const length = was && was.allDay === allDay ? read(was.end) - read(was.start) : allDay ? 0 : HOUR;
  const end = given.end ?? write(read(start) + length, allDay);
  if (allDay) return { allDay, startDate: start, endDate: end };
  // An event planned in another zone keeps it, unless Claude names a new one.
  const keep = given.timeZone === undefined && before && !before.allDay && isTimeZone(before.timeZone);
  if (!keep || before.timeZone === typedIn) return { allDay, start, end, timeZone: typedIn };
  const there = (clock: string) => clockIn(momentIn(clock, typedIn), before.timeZone);
  return { allDay, start: there(start), end: there(end), timeZone: before.timeZone };
}

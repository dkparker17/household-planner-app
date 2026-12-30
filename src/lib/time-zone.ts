export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 60) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Making one is slow, and a repeating event needs it for every date. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockFor(timeZone: string): Intl.DateTimeFormat {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    clocks.set(timeZone, clock);
  }
  return clock;
}

/** The clock and calendar in a time zone at one moment, such as "2027-01-14T14:00". */
export function clockIn(iso: string, timeZone = deviceTimeZone()): string {
  const parts = clockFor(timeZone).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/**
 * The exact moment of a clock time in a time zone. A time that the clocks skip moves
 * forward by the skipped hour, as it does in Postgres.
 */
export function momentIn(clock: string, timeZone: string): string {
  const wanted = Date.parse(`${clock}Z`);
  const ahead = (at: number) => Date.parse(`${clockIn(new Date(at).toISOString(), timeZone)}Z`) - at;
  const first = wanted - ahead(wanted);
  const second = wanted - ahead(first); // The offset can differ on the day the clocks change.
  const exact = second + ahead(second) === wanted;
  return new Date(exact ? second : Math.max(first, second)).toISOString();
}

/** "America/New_York" becomes "New York". */
const placeName = (timeZone: string) => timeZone.split("/").at(-1)!.replaceAll("_", " ");

/** The start where it was planned, such as "5:00 PM in New York". Empty if the clocks agree. */
export function originalTime(startsAt: string, timeZone: string): string {
  if (!isTimeZone(timeZone)) return `planned in ${placeName(timeZone)} time`; // An outdated device.
  const [here, there] = [clockIn(startsAt), clockIn(startsAt, timeZone)];
  if (here === there) return "";
  const otherDay = here.slice(0, 10) !== there.slice(0, 10);
  const time = new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: otherDay ? "short" : undefined,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(startsAt));
  return `${time} in ${placeName(timeZone)}`;
}

// Due dates are plain "YYYY-MM-DD" text, which sorts correctly and has no time zone.

/** The calendar date on this device. */
export function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(day: string, days: number): string {
  // In UTC, where every day has 24 hours, so clock changes can't skip or repeat one.
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** In words, so lateness never depends on color alone. */
export function overdueBy(day: string, today: string): string {
  const days = Math.round((Date.parse(today) - Date.parse(day)) / 86_400_000); // Both are midnight UTC.
  return `Overdue by ${days} ${days === 1 ? "day" : "days"}`;
}

export function formatDay(day: string, today: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** "14:30" as this device writes it. A task's time is the same on every clock, so no zone is involved. */
export const formatClock = (time: string) =>
  new Intl.DateTimeFormat(undefined, { timeZone: "UTC", hour: "numeric", minute: "2-digit" }).format(new Date(`2000-01-01T${time}Z`));

type Due = { dueDate: string | null; dueTime?: string | null };

/** "Wed, Dec 30, 2:30 PM", without the time if it has none. Empty without a date. */
export const formatDue = ({ dueDate, dueTime }: Due, today: string) =>
  dueDate ? `${formatDay(dueDate, today)}${dueTime ? `, ${formatClock(dueTime)}` : ""}` : "";

/** Sorts tasks by day, then time. Those without one come last. */
export const byDue = (a: Due, b: Due) => {
  const [one, two] = [a, b].map(({ dueDate, dueTime }) => `${dueDate ?? "9999"} ${dueTime ?? "99"}`);
  return one.localeCompare(two);
};

/** Written out, for where there is room: "Wednesday, December 30". */
export const longDay = (day: string) =>
  new Intl.DateTimeFormat(undefined, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(
    new Date(`${day}T00:00:00Z`),
  );

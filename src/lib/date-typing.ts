/** Typing a date one part at a time, moving on by itself and filling in the year. */

export type Part = "month" | "day" | "year";
export type Parts = Record<Part, string>;

export const EMPTY: Parts = { month: "", day: "", year: "" };
const LIMITS: Record<Part, number> = { month: 12, day: 31, year: 9999 };

export function toParts(date: string): Parts {
  const [year = "", month = "", day = ""] = date.split("-");
  return { month, day, year };
}

/** The date, or null while a part is missing or there is no such day. */
export function toDate({ month, day, year }: Parts): string | null {
  if (year.length !== 4 || !Number(month) || !Number(day)) return null;
  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const real = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(real.getTime()) && real.toISOString().slice(0, 10) === date ? date : null;
}

/** This year, or next year once the month has passed. `from` is today, or the first day allowed if that is later. */
export function yearFor(month: number, from: string): string {
  const [year, now] = from.split("-").map(Number);
  return String(month < now ? year + 1 : year);
}

/** What one part says after typing in it, and whether it can't be anything else, so the cursor can move on. */
export function readPart(part: Part, typed: string): { text: string; done: boolean } {
  const size = part === "year" ? 4 : 2;
  let digits = typed.replace(/\D/g, "");
  // One digit too many starts again with that digit.
  if (digits.length > size || Number(digits) > LIMITS[part]) digits = digits.slice(-1);
  if (part === "year") return { text: digits, done: digits.length === size };
  const number = Number(digits);
  const done = number > 0 && (digits.length === size || number * 10 > LIMITS[part]);
  return { text: done ? digits.padStart(2, "0") : digits.length === size ? "0" : digits, done };
}

/** On leaving a part: "1" is written as "01", and the year "27" as "2027". */
export function tidy(part: Part, text: string): string {
  if (part === "year") return text.length === 2 ? `20${text}` : text;
  return Number(text) ? text.padStart(2, "0") : "";
}

/** The arrow keys: one up or down, going round at the ends. */
export function stepPart(part: Part, text: string, by: 1 | -1, today: string): string {
  if (!Number(text)) return toParts(today)[part];
  const next = Number(text) + by;
  if (part === "year") return String(next).padStart(4, "0");
  return String(next < 1 ? LIMITS[part] : next > LIMITS[part] ? 1 : next).padStart(2, "0");
}

/** The order and the marks between the parts, as this device writes dates. */
export function dateLayout(locale?: string): { order: Part[]; mark: string } {
  const parts = new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(0);
  const order = parts.map((part) => part.type).filter((type): type is Part => type in EMPTY);
  return { order, mark: parts.find((part) => part.type === "literal")?.value.trim() || "/" };
}

/** A whole date that was pasted: 2027-01-15, or in this device's own order. */
export function readPasted(text: string, order: Part[]): Parts | null {
  const groups = text.trim().match(/^(\d{1,4})\D+(\d{1,4})\D+(\d{1,4})$/)?.slice(1);
  if (!groups) return null;
  const names: Part[] = groups[0].length === 4 ? ["year", "month", "day"] : order;
  const parts = { ...EMPTY };
  names.forEach((name, index) => (parts[name] = tidy(name, groups[index])));
  return toDate(parts) ? parts : null;
}

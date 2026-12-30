import "server-only";
import { and, asc, eq, getTableColumns, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { addDays } from "../../lib/dates";
import {
  daysBetween,
  fitsBetween,
  isRepeatDate,
  lengthInDays,
  repeatDates,
  REPEATS,
  startDay,
  type Repeats,
} from "../../lib/repeats";
import { isTimeZone } from "../../lib/time-zone";
import { events, eventTags, type DateChanges, type EventWhen } from "../db/schema";
import type { Database } from "../db/types";
import type { SavedPage } from "../../lib/page";
import { convertOld, storedPage } from "../page/stored";
import { accessibleTo } from "./access";
import { FROM_USER, type Origin, type Tx } from "./activity";
import {
  changeFor,
  datesColumn,
  datesStore,
  datesWithoutPages,
  hasDate,
  onDate,
  type DateChange,
  type Dates,
} from "./event-dates";
import {
  checkOwner,
  checkTags,
  dayRange,
  homeField,
  isMember,
  itemFields,
  itemStore,
  toItemPage,
  type ItemPage,
  onlyGiven,
  plainDate,
  refuseInput,
  withEdits,
  type Days,
  type ItemRefusal,
  type PlaceRefusal,
  type Tagged,
} from "./items";
import { checkPlace, homeColumn, lockPlaces } from "./places";
import type { Viewer } from "./viewer";

type Row = typeof events.$inferSelect;
type EventRow = Row & { dates: Dates };

export type { EventWhen } from "../db/schema";

/** Who an event is for: one member's ID, or "both". Never empty, so nobody has to guess what a blank means. */
export type Person = string;
/** What leaves the server. Household and deletion details stay behind. */
export type PlannerEvent = Pick<Row, "id" | "ownerId" | "visibility" | "title" | "location" | "version"> & ItemPage & {
  person: Person;
  when: EventWhen;
  tagIds: string[];
  /** Its home dashboard, if it has one that the viewer can open. Always the same for every date. */
  dashboardId: string | null;
  /** How it repeats, or null if it happens once. */
  repeats: Repeats | null;
  /** Which date of a repeating event this is. It stays the same if that one is moved. Null for the event as a whole. */
  date: string | null;
};
/** An event in a list. Its page can be long, so it is loaded only when the event is opened. */
export type EventSummary = Omit<PlannerEvent, keyof ItemPage> & { hasPage: boolean };

export type EventRefusal =
  | ItemRefusal<PlannerEvent>
  | PlaceRefusal
  | { ok: false; reason: "must_be_shared" | "unknown_person" | "ends_before_start" }
  /** It repeats, and the caller didn't say whether to change one date or all of them. */
  | { ok: false; reason: "which_dates" }
  /** Who can see it, how it repeats and its dashboard can't differ for one date. */
  | { ok: false; reason: "all_dates_only" }
  /** One wouldn't be over before the next begins. */
  | { ok: false; reason: "too_long_to_repeat" }
  /** Dates changed or deleted on their own would go back to normal. Ask first, then send `reset`. */
  | { ok: false; reason: "resets_dates"; count: number };
export type EventResult = { ok: true; event: PlannerEvent } | EventRefusal;

/** A clock time with no zone, such as "2027-01-14T14:00". */
const clockTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/)
  .refine((s) => plainDate.safeParse(s.slice(0, 10)).success);
const when = z.discriminatedUnion("allDay", [
  z.strictObject({ allDay: z.literal(true), startDate: plainDate, endDate: plainDate }),
  z.strictObject({
    allDay: z.literal(false),
    start: clockTime,
    end: clockTime,
    // Named zones only. Postgres reads an offset such as "+05:00" the opposite way round.
    timeZone: z.string().regex(/^[A-Za-z]/).refine(isTimeZone),
  }),
]);
const { title, page, edits, visibility, tagIds } = itemFields;
const fields = {
  title,
  location: z
    .string()
    .trim()
    .max(200)
    .refine((s) => !s.includes("\0")),
  page,
  visibility,
  person: z.union([z.literal("both"), z.uuid().toLowerCase()]),
  when,
  tagIds,
  repeats: z.strictObject({ every: z.enum(REPEATS), until: plainDate.nullable() }).nullable(),
  dashboardId: homeField,
};
// Strict, so a caller that sends an owner or household is refused rather than ignored.
// `person` has no default: leaving it out is refused, not taken to mean both.
const newEvent = z.strictObject({
  ...fields,
  location: fields.location.default(""),
  page: page.prefault([]),
  tagIds: tagIds.default([]),
  repeats: fields.repeats.default(null),
  dashboardId: fields.dashboardId.default(null),
});
const eventChanges = z.strictObject({ ...fields, edits }).partial().transform(onlyGiven);

export type NewEvent = z.input<typeof newEvent>;
export type EventChanges = z.input<typeof eventChanges>;

/**
 * Which dates of a repeating event to change. There is no default, so nobody changes all of
 * them by leaving it out. With "all", `date` is the one that was open: if it was moved to
 * another day, every date moves by as much.
 */
const which = z
  .discriminatedUnion("scope", [
    z.strictObject({ scope: z.literal("one"), date: plainDate }),
    z.strictObject({
      scope: z.literal("all"),
      date: plainDate.optional(),
      /** The person was told that dates changed on their own will be reset. */
      reset: z.boolean().optional(),
    }),
  ])
  .optional();
export type Which = z.input<typeof which>;

const tagIdsColumn = sql<string[]>`(
  select coalesce(json_agg(tag_id order by tag_id), '[]'::json) from event_tags where event_id = "events"."id"
)`;

type Times = Pick<Row, "allDay" | "startsAt" | "endsAt" | "timeZone" | "startDate" | "endDate">;
type Rule = Pick<Row, "repeats" | "repeatUntil">;

/** The database guarantees that the fields for each kind are filled in. */
export const toWhen = (row: Times): EventWhen =>
  row.allDay
    ? { allDay: true, startDate: row.startDate!, endDate: row.endDate! }
    : {
        allDay: false,
        startsAt: row.startsAt!.toISOString(),
        endsAt: row.endsAt!.toISOString(),
        timeZone: row.timeZone!,
      };

export const toRepeats = ({ repeats, repeatUntil }: Rule): Repeats | null =>
  repeats && { every: repeats, until: repeatUntil };
const fromRepeats = (repeats: Repeats | null): Rule => ({
  repeats: repeats?.every ?? null,
  repeatUntil: repeats?.until ?? null,
});

/** The event as a whole, with the times of its first date. */
function toEvent(row: Tagged<Row>): PlannerEvent {
  const { id, ownerId, visibility, title, location, version, tagIds } = row;
  const page = toItemPage(storedPage(row, row.page), row.page);
  const person = row.personId ?? "both";
  const when = toWhen(row);
  return { id, ownerId, person, visibility, title, location, ...page, version, when, tagIds, dashboardId: row.home ?? null, repeats: toRepeats(row), date: null };
}

/** The event on one date. Expects a date that it falls on. */
function toEventOn(row: Tagged<EventRow>, date: string): PlannerEvent {
  const { page, ...changes } = row.dates[date]?.changes ?? {};
  return {
    ...onDate(toEvent(row), date, { ...row.dates, [date]: { deleted: false, changes } }),
    ...(page !== undefined && toItemPage(savedOn(page), originalOn(page))),
    date,
  };
}

type DatePage = NonNullable<DateChanges["page"]>;
/** One date's own page, which is still text if it was saved before pages had blocks. */
const savedOn = (page: DatePage): SavedPage => (typeof page === "string" ? convertOld(page) : page);
const originalOn = (page: DatePage) => (typeof page === "string" ? page : (page.original ?? ""));

const fallsOn = (row: EventRow, date: string) =>
  hasDate({ when: toWhen(row), repeats: toRepeats(row), dates: row.dates }, date);

export const eventStore = itemStore<EventRow, PlannerEvent>({
  type: "event",
  table: events,
  tagPairs: { table: eventTags, itemKey: "eventId" },
  original: "page",
  fields: [
    "title",
    "location",
    "page",
    "blocks",
    "blocksFormat",
    "blocksText",
    "personId",
    "allDay",
    "startsAt",
    "endsAt",
    "timeZone",
    "startDate",
    "endDate",
    "repeats",
    "repeatUntil",
    "dashboardId",
  ],
  home: "dashboardId",
  dates: datesStore,
  toItem: toEvent,
});

/**
 * Turns clock times into exact moments. Postgres does it, because it knows every zone's
 * daylight saving rules. A time that the clocks skip moves forward by the skipped hour.
 */
async function toTimes(
  db: Database,
  input: z.output<typeof when>,
): Promise<Times | { ok: false; reason: "invalid" | "ends_before_start" }> {
  if (input.allDay) {
    const { startDate, endDate } = input;
    if (endDate < startDate) return { ok: false, reason: "ends_before_start" };
    return { allDay: true, startDate, endDate, startsAt: null, endsAt: null, timeZone: null };
  }
  const { start, end, timeZone } = input;
  const moment = (clock: string) =>
    sql<string>`extract(epoch from ${clock}::text::timestamp at time zone ${timeZone}::text)::text`;
  try {
    // Its own transaction, so a zone Postgres doesn't know can't spoil one already under way.
    const [found] = await db.transaction((tx) =>
      tx.select({ start: moment(start), end: moment(end) }).from(sql`(select 1) as one`),
    );
    const [startsAt, endsAt] = [found.start, found.end].map((seconds) => new Date(Number(seconds) * 1000));
    if (endsAt <= startsAt) return { ok: false, reason: "ends_before_start" };
    return { allDay: false, startsAt, endsAt, timeZone, startDate: null, endDate: null };
  } catch (error) {
    const cause = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined;
    if (cause?.code === "22023") return { ok: false, reason: "invalid" };
    throw error;
  }
}

/** An event for the other person, or for both, must be shared. The database enforces this too. */
async function checkPerson(
  db: Pick<Database, "select">,
  viewer: Viewer,
  event: Pick<Row, "ownerId" | "personId" | "visibility">,
): Promise<EventRefusal | null> {
  if (event.personId && !(await isMember(db, viewer, event.personId))) return { ok: false, reason: "unknown_person" };
  if (event.visibility === "private" && event.personId !== event.ownerId) {
    return { ok: false, reason: "must_be_shared" };
  }
  return null;
}

const toPersonId = (person: Person) => (person === "both" ? null : person);

/** Whether it touches these days somewhere in the world. The same test as in the query below. */
function touches(when: EventWhen, { from, to }: Days): boolean {
  if (when.allDay) return when.startDate <= to && when.endDate >= from;
  return when.startsAt < `${addDays(to, 2)}T00:00:00.000Z` && when.endsAt > `${addDays(from, -1)}T00:00:00.000Z`;
}

/** Every date of a repeating event that touches these days, each as an event of its own. */
function spread(row: Tagged<EventRow>, days: Days): PlannerEvent[] {
  const when = toWhen(row);
  const repeats = toRepeats(row)!;
  // It can begin before these days and still be going on.
  const from = addDays(days.from, -Math.ceil(lengthInDays(when)) - 1);
  const dates = repeatDates(repeats, startDay(when), { from, to: addDays(days.to, 2) });
  // One that was moved can be far from its own date.
  const moved = Object.keys(row.dates).filter((date) => row.dates[date].changes.when && !dates.includes(date));
  return [...dates, ...moved.filter((date) => isRepeatDate(repeats, startDay(when), date))]
    .filter((date) => !row.dates[date]?.deleted)
    .map((date) => toEventOn(row, date))
    .filter((event) => touches(event.when, days));
}

const startOf = ({ when }: PlannerEvent) => (when.allDay ? when.startDate : when.startsAt);
/** All-day events first, then by when they start. For the calendar, which puts each under its day. */
const inOrder = (a: PlannerEvent, b: PlannerEvent) =>
  Number(b.when.allDay) - Number(a.when.allDay) || (startOf(a) < startOf(b) ? -1 : startOf(a) > startOf(b) ? 1 : 0);

/** By when they start, whether or not they are all day. */
const byStart = (a: PlannerEvent, b: PlannerEvent) => (startOf(a) < startOf(b) ? -1 : startOf(a) > startOf(b) ? 1 : 0);

/** Events with everything but their pages. */
async function listRows(db: Database, viewer: Viewer, which: SQL | undefined) {
  // Every column except the long ones.
  const { page: _, blocks: _blocks, blocksText: _text, ...columns } = getTableColumns(events);
  const hasPage = sql<boolean>`case when ${events.blocks} is null then ${events.page} <> '' else ${events.blocks} <> '[]' end`;
  const rows = await db
    .select({ ...columns, hasPage, tagIds: tagIdsColumn, dates: datesWithoutPages, home: homeColumn(viewer, events.dashboardId) })
    .from(events)
    .where(and(accessibleTo(viewer, events), isNull(events.deletedAt), which))
    .orderBy(asc(events.createdAt), asc(events.id));
  return rows.map(({ hasPage, ...row }) => ({ hasPage, row: { ...row, page: "", blocks: [], blocksText: "" } }));
}
const toSummary = ({ page: _, pageFormat: _format, original: _original, ...event }: PlannerEvent & { hasPage: boolean }): EventSummary => event;

/** Every event in these dashboards. A repeating one is listed once, as a whole. Expects dashboards the viewer may see. */
export async function listEventsIn(db: Database, viewer: Viewer, dashboardIds: string[]): Promise<EventSummary[]> {
  const rows = await listRows(db, viewer, inArray(events.dashboardId, dashboardIds));
  return rows.map(({ hasPage, row }) => ({ hasPage, ...toEvent(row) })).sort(byStart).map(toSummary);
}

/**
 * Events that touch these days, both included. A repeating one is listed once for each date.
 * The server doesn't know the device's time zone, so timed events come with a day to spare on
 * each side, and the device places them.
 */
export async function listEvents(
  db: Database,
  viewer: Viewer,
  days: Days,
): Promise<{ ok: true; events: EventSummary[] } | { ok: false; reason: "invalid" }> {
  const parsed = dayRange.safeParse(days);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { from, to } = parsed.data;
  const midnight = (date: string, plus: number) =>
    sql`(${date}::date + ${plus}::int)::timestamp at time zone 'UTC'`;
  const rows = await listRows(
    db,
    viewer,
    // Repeating ones are worked out below.
    sql`case when ${events.repeats} is not null then true
      when ${events.allDay} then ${events.startDate} <= ${to}::date and ${events.endDate} >= ${from}::date
      else ${events.startsAt} < ${midnight(to, 2)} and ${events.endsAt} > ${midnight(from, -1)}
    end`,
  );
  const found = rows.flatMap(({ hasPage, row }) => {
    // A date with its own page brings its own `hasPage`, which replaces the event's.
    return (row.repeats ? spread(row, parsed.data) : [toEvent(row)]).map((event) => ({ hasPage, ...event }));
  });
  return { ok: true, events: found.sort(inOrder).map(toSummary) };
}

/** One event with its page, for opening it. With a date, a repeating event as it is on that date. */
export async function getEvent(db: Database, viewer: Viewer, id: string, date?: string): Promise<EventResult> {
  if (!z.uuid().safeParse(id).success || !plainDate.optional().safeParse(date).success) {
    return { ok: false, reason: "invalid" };
  }
  const [row] = await db
    .select({ ...getTableColumns(events), tagIds: tagIdsColumn, dates: datesColumn, home: homeColumn(viewer, events.dashboardId) })
    .from(events)
    .where(and(eq(events.id, id), accessibleTo(viewer, events), isNull(events.deletedAt)));
  if (!row || (date !== undefined && !fallsOn(row, date))) return { ok: false, reason: "not_found" };
  return { ok: true, event: date === undefined ? toEvent(row) : toEventOn(row, date) };
}

/** What a repeating event needs: a last day that isn't before the first, and room between two dates. */
function checkRepeats(row: Times & Rule): EventRefusal | null {
  const repeats = toRepeats(row);
  if (!repeats) return null;
  const when = toWhen(row);
  if (repeats.until !== null && repeats.until < startDay(when)) return { ok: false, reason: "ends_before_start" };
  return fitsBetween(when, repeats.every) ? null : { ok: false, reason: "too_long_to_repeat" };
}

export async function createEvent(
  db: Database,
  viewer: Viewer,
  input: NewEvent,
  origin: Origin = FROM_USER,
): Promise<EventResult> {
  const parsed = newEvent.safeParse(input);
  if (!parsed.success) return refuseInput(parsed.error);
  const { tagIds, person, when, repeats, page, ...rest } = parsed.data;
  const times = await toTimes(db, when);
  if ("ok" in times) return times;
  const values = { ...rest, ...page, ...times, ...fromRepeats(repeats), personId: toPersonId(person) };

  return db.transaction(async (tx): Promise<EventResult> => {
    if (values.dashboardId) await lockPlaces(tx, viewer);
    const place = await checkPlace(tx, viewer, "dashboardId", values, true);
    const refusal =
      checkRepeats(values) ??
      (await checkPerson(tx, viewer, { ...values, ownerId: viewer.userId })) ??
      (place.ok ? null : place) ??
      (await checkTags(tx, viewer, tagIds));
    if (refusal) return refusal;
    return { ok: true, event: await eventStore.insert(tx, values, tagIds, { viewer, origin }) };
  });
}

type Edit = Omit<z.output<typeof eventChanges>, "edits">;
type Saved = { ok: true; event: PlannerEvent };
type By = { viewer: Viewer; origin: Origin };

/** The same clock times, some days earlier or later. */
function shiftDays(input: z.output<typeof when>, by: number): z.output<typeof when> {
  if (input.allDay) return { ...input, startDate: addDays(input.startDate, by), endDate: addDays(input.endDate, by) };
  const shift = (clock: string) => `${addDays(clock.slice(0, 10), by)}${clock.slice(10)}`;
  return { ...input, start: shift(input.start), end: shift(input.end) };
}

/** Edits an event that happens once, or every date of one that repeats. */
async function changeAll(
  tx: Tx,
  row: Tagged<EventRow>,
  edit: Edit,
  { date, reset = false }: { date?: string; reset?: boolean },
  { viewer, origin }: By,
): Promise<Saved | EventRefusal> {
  const { person, when, repeats, page, ...rest } = edit;
  const opened = date !== undefined && fallsOn(row, date) ? date : null;
  // Times typed for a date that is gone would move the first date there instead.
  if (when && date !== undefined && !opened) return { ok: false, reason: "not_found" };
  // The times typed are for the date that was open. Move them back to the first date.
  const back = opened ? daysBetween(startDay(toEventOn(row, opened).when), startDay(toWhen(row))) : 0;
  const times = when && (await toTimes(tx, shiftDays(when, back)));
  if (times && "ok" in times) return times;
  const changes = {
    ...rest,
    ...page,
    ...times,
    ...(repeats !== undefined && fromRepeats(repeats)),
    ...(person !== undefined && { personId: toPersonId(person) }),
  };
  const next = { ...row, ...changes };

  const dates: Record<string, DateChange | null> = {};
  const changed = Object.keys(row.dates);
  const newDates = next.repeats !== row.repeats || startDay(toWhen(next)) !== startDay(toWhen(row));
  if (newDates) {
    // The ones changed on their own don't line up any more.
    for (const date of changed) dates[date] = null;
  } else if (opened && row.dates[opened]) {
    // What was typed is meant for the open date too, so it can't keep its own value there.
    const kept = Object.entries(row.dates[opened].changes).filter(([key]) => !(key in edit));
    dates[opened] = changeFor(false, Object.fromEntries(kept), {});
  }
  const left = Object.values({ ...row.dates, ...dates }).flatMap((change) => change?.changes.person ?? []);

  const place = await checkPlace(tx, viewer, "dashboardId", next, "dashboardId" in changes, { visibility: row.visibility, home: row.home ?? null });
  const refusal =
    checkOwner(viewer, row, next) ??
    checkRepeats(next) ??
    (await checkPerson(tx, viewer, next)) ??
    (place.ok ? null : place) ??
    // One date may be for someone the event isn't for.
    (next.visibility === "private" && left.some((personOnDate) => personOnDate !== next.ownerId)
      ? { ok: false as const, reason: "must_be_shared" as const }
      : null) ??
    (await checkTags(tx, viewer, changes.tagIds));
  if (refusal) return refusal;
  if (newDates && changed.length > 0 && !reset) return { ok: false, reason: "resets_dates", count: changed.length };
  return { ok: true, event: await eventStore.save(tx, row, { ...changes, ...(place.ok && place.changes), dates }, { viewer, origin, action: "update" }) };
}
/** Edits one date of a repeating event, and leaves the rest alone. */
async function changeOne(
  tx: Tx,
  row: Tagged<EventRow>,
  edit: Edit,
  date: string,
  { viewer, origin }: By,
): Promise<Saved | EventRefusal> {
  const { visibility, repeats, dashboardId, when, page, ...rest } = edit;
  if (visibility !== undefined || repeats !== undefined || dashboardId !== undefined) return { ok: false, reason: "all_dates_only" };
  const times = when && (await toTimes(tx, when));
  if (times && "ok" in times) return times;
  const before = row.dates[date]?.changes;
  const original = before?.page === undefined ? "" : originalOn(before.page);
  const changes = {
    ...before,
    ...rest,
    ...(page && { page: { ...page, ...(original && { original }) } }),
    ...(times && { when: toWhen(times) }),
  };
  const usual = { ...toEventOn({ ...row, dates: {} }, date), page: storedPage(row, row.page) };
  const personId = toPersonId(changes.person ?? usual.person);
  const refusal = (await checkPerson(tx, viewer, { ...row, personId })) ?? (await checkTags(tx, viewer, rest.tagIds));
  if (refusal) return refusal;
  return saveDate(tx, row, date, changeFor(false, changes, usual), { viewer, origin });
}

/** Saves one date as a change to the event, so the same lock, version, log and undo cover it. */
async function saveDate(tx: Tx, row: Tagged<EventRow>, date: string, change: DateChange | null, by: By): Promise<Saved> {
  const { version } = await eventStore.save(tx, row, { dates: { [date]: change } }, { ...by, action: "update" });
  const { [date]: _, ...others } = row.dates;
  return { ok: true, event: toEventOn({ ...row, version, dates: change ? { ...others, [date]: change } : others }, date) };
}

/** Edits an event, including who it is for, when it is and whether it is shared. */
export async function updateEvent(
  db: Database,
  viewer: Viewer,
  id: string,
  seenVersion: number,
  input: EventChanges,
  origin: Origin = FROM_USER,
  dates?: Which,
): Promise<EventResult> {
  const parsed = z.tuple([eventChanges, which]).safeParse([input, dates]);
  if (!parsed.success) return refuseInput(parsed.error);
  const [changesGiven, on] = parsed.data;
  const by = { viewer, origin };
  const seen = { version: seenVersion };
  const places = "dashboardId" in changesGiven || "visibility" in changesGiven;
  const result = await eventStore.withLocked(db, viewer, id, { seen, places }, async (tx, row): Promise<EventResult> => {
    // Edits are to the page of the date that was open.
    const opened = on?.date !== undefined && fallsOn(row, on.date) ? toEventOn(row, on.date) : toEvent(row);
    const edited = withEdits(changesGiven, opened.page);
    if (!edited.ok) return edited;
    const edit = edited.changes;
    if (on?.scope === "one") {
      return fallsOn(row, on.date) ? changeOne(tx, row, edit, on.date, by) : { ok: false, reason: "not_found" };
    }
    if (row.repeats && !on) return { ok: false, reason: "which_dates" };
    return changeAll(tx, row, edit, on ?? {}, by);
  });
  if (result.ok || result.reason !== "conflict" || !on?.date) return result;
  // Show the latest version of the date that was open, unless it is gone.
  const latest = await getEvent(db, viewer, id, on.date);
  return latest.ok ? { ...result, latest: latest.event } : latest;
}

/** Hides the event, or one date of it, rather than erasing it, so it can be undone. */
export async function deleteEvent(
  db: Database,
  viewer: Viewer,
  id: string,
  origin: Origin = FROM_USER,
  dates?: Which,
): Promise<EventResult> {
  const parsed = which.safeParse(dates);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const on = parsed.data;
  return eventStore.withLocked(db, viewer, id, {}, async (tx, row): Promise<EventResult> => {
    if (on?.scope === "one") {
      if (!fallsOn(row, on.date)) return { ok: false, reason: "not_found" };
      return saveDate(tx, row, on.date, { deleted: true, changes: row.dates[on.date]?.changes ?? {} }, { viewer, origin });
    }
    if (row.repeats && !on) return { ok: false, reason: "which_dates" };
    const by = { viewer, origin, action: "delete" } as const;
    return { ok: true, event: await eventStore.save(tx, row, { deletedAt: new Date() }, by) };
  });
}

/**
 * Brings back a deleted event, or one deleted date of it, given the version that deleting
 * returned. Refused if anything changed since.
 */
export async function restoreEvent(
  db: Database,
  viewer: Viewer,
  id: string,
  seenVersion: number,
  date?: string,
): Promise<EventResult> {
  if (!plainDate.optional().safeParse(date).success) return { ok: false, reason: "invalid" };
  const seen = { version: seenVersion };
  if (date !== undefined) {
    return eventStore.withLocked(db, viewer, id, { seen }, async (tx, row): Promise<EventResult> => {
      const gone = row.dates[date];
      if (!gone?.deleted) return { ok: false, reason: "not_found" };
      return saveDate(tx, row, date, changeFor(false, gone.changes, {}), { viewer, origin: FROM_USER });
    });
  }
  return eventStore.withLocked(db, viewer, id, { seen, state: "deleted" }, async (tx, row): Promise<EventResult> => {
    const by = { viewer, origin: FROM_USER, action: "restore" } as const;
    return { ok: true, event: await eventStore.save(tx, row, { deletedAt: null }, by) };
  });
}

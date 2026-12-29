import "server-only";
import { and, asc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { isTimeZone } from "../../lib/time-zone";
import { events, eventTags } from "../db/schema";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
import { FROM_USER, type Origin } from "./activity";
import {
  checkOwner,
  checkTags,
  isMember,
  itemFields,
  itemStore,
  onlyGiven,
  plainDate,
  type ItemRefusal,
  type Tagged,
} from "./items";
import type { Viewer } from "./viewer";

type Row = typeof events.$inferSelect;

/** Who an event is for: one member's ID, or "both". Never empty, so nobody has to guess what a blank means. */
export type Person = string;
export type EventWhen =
  /** The end is the last day, not the day after. */
  | { allDay: true; startDate: string; endDate: string }
  /** Exact moments, plus the time zone it was planned in. The device shows them in its own zone. */
  | { allDay: false; startsAt: string; endsAt: string; timeZone: string };

/** What leaves the server. Household and deletion details stay behind. */
export type PlannerEvent = Pick<Row, "id" | "ownerId" | "visibility" | "title" | "location" | "page" | "version"> & {
  person: Person;
  when: EventWhen;
  tagIds: string[];
};
/** An event in a list. Its page can be long, so it is loaded only when the event is opened. */
export type EventSummary = Omit<PlannerEvent, "page"> & { hasPage: boolean };

export type EventRefusal =
  | ItemRefusal<PlannerEvent>
  | { ok: false; reason: "must_be_shared" | "unknown_person" | "ends_before_start" };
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
const { title, page, visibility, tagIds } = itemFields;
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
};
// Strict, so a caller that sends an owner or household is refused rather than ignored.
// `person` has no default: leaving it out is refused, not taken to mean both.
const newEvent = z.strictObject({
  ...fields,
  location: fields.location.default(""),
  page: page.default(""),
  tagIds: tagIds.default([]),
});
const eventChanges = z.strictObject(fields).partial().transform(onlyGiven);
/** Longer than any calendar view, short enough that one request can't ask for everything. */
const MAX_DAYS = 100;
const range = z
  .strictObject({ from: plainDate, to: plainDate })
  .refine(({ from, to }) => from <= to && Date.parse(to) - Date.parse(from) <= MAX_DAYS * 86_400_000);

export type NewEvent = z.input<typeof newEvent>;
export type EventChanges = z.input<typeof eventChanges>;

const tagIdsColumn = sql<string[]>`(
  select coalesce(json_agg(tag_id order by tag_id), '[]'::json) from event_tags where event_id = "events"."id"
)`;

type Times = Pick<Row, "allDay" | "startsAt" | "endsAt" | "timeZone" | "startDate" | "endDate">;

/** The database guarantees that the fields for each kind are filled in. */
const toWhen = (row: Times): EventWhen =>
  row.allDay
    ? { allDay: true, startDate: row.startDate!, endDate: row.endDate! }
    : {
        allDay: false,
        startsAt: row.startsAt!.toISOString(),
        endsAt: row.endsAt!.toISOString(),
        timeZone: row.timeZone!,
      };

function toEvent(row: Tagged<Row>): PlannerEvent {
  const { id, ownerId, visibility, title, location, page, version, tagIds } = row;
  const person = row.personId ?? "both";
  return { id, ownerId, person, visibility, title, location, page, version, when: toWhen(row), tagIds };
}

export const eventStore = itemStore<Row, PlannerEvent>({
  type: "event",
  table: events,
  tagPairs: { table: eventTags, itemKey: "eventId" },
  fields: [
    "title",
    "location",
    "page",
    "personId",
    "allDay",
    "startsAt",
    "endsAt",
    "timeZone",
    "startDate",
    "endDate",
  ],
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

/**
 * Events that touch these days, both included. The server doesn't know the device's time
 * zone, so timed events come with a day to spare on each side, and the device places them.
 */
export async function listEvents(
  db: Database,
  viewer: Viewer,
  days: { from: string; to: string },
): Promise<{ ok: true; events: EventSummary[] } | { ok: false; reason: "invalid" }> {
  const parsed = range.safeParse(days);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { from, to } = parsed.data;
  const midnight = (date: string, plus: number) =>
    sql`(${date}::date + ${plus}::int)::timestamp at time zone 'UTC'`;
  const { page: _, ...columns } = getTableColumns(events);
  const rows = await db
    .select({ ...columns, hasPage: sql<boolean>`${events.page} <> ''`, tagIds: tagIdsColumn })
    .from(events)
    .where(
      and(
        accessibleTo(viewer, events),
        isNull(events.deletedAt),
        sql`case when ${events.allDay}
          then ${events.startDate} <= ${to}::date and ${events.endDate} >= ${from}::date
          else ${events.startsAt} < ${midnight(to, 2)} and ${events.endsAt} > ${midnight(from, -1)}
        end`,
      ),
    )
    .orderBy(
      sql`${events.startDate} asc nulls last`,
      asc(events.startsAt),
      asc(events.createdAt),
      asc(events.id),
    );
  return {
    ok: true,
    events: rows.map(({ hasPage, ...row }) => {
      const { page: _, ...event } = toEvent({ ...row, page: "" });
      return { ...event, hasPage };
    }),
  };
}

/** One event with its page, for opening it. */
export async function getEvent(db: Database, viewer: Viewer, id: string): Promise<EventResult> {
  if (!z.uuid().safeParse(id).success) return { ok: false, reason: "invalid" };
  const [row] = await db
    .select({ ...getTableColumns(events), tagIds: tagIdsColumn })
    .from(events)
    .where(and(eq(events.id, id), accessibleTo(viewer, events), isNull(events.deletedAt)));
  return row ? { ok: true, event: toEvent(row) } : { ok: false, reason: "not_found" };
}

export async function createEvent(
  db: Database,
  viewer: Viewer,
  input: NewEvent,
  origin: Origin = FROM_USER,
): Promise<EventResult> {
  const parsed = newEvent.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { tagIds, person, when, ...rest } = parsed.data;
  const times = await toTimes(db, when);
  if ("ok" in times) return times;
  const values = { ...rest, ...times, personId: toPersonId(person) };

  return db.transaction(async (tx): Promise<EventResult> => {
    const refusal =
      (await checkPerson(tx, viewer, { ...values, ownerId: viewer.userId })) ?? (await checkTags(tx, viewer, tagIds));
    if (refusal) return refusal;
    return { ok: true, event: await eventStore.insert(tx, values, tagIds, { viewer, origin }) };
  });
}

/** Edits an event, including who it is for, when it is and whether it is shared. */
export async function updateEvent(
  db: Database,
  viewer: Viewer,
  id: string,
  seenVersion: number,
  input: EventChanges,
  origin: Origin = FROM_USER,
): Promise<EventResult> {
  const parsed = eventChanges.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { person, when, ...rest } = parsed.data;
  const times = when && (await toTimes(db, when));
  if (times && "ok" in times) return times;
  const changes = { ...rest, ...times, ...(person !== undefined && { personId: toPersonId(person) }) };

  return eventStore.withLocked(db, viewer, id, { seen: { version: seenVersion } }, async (tx, row): Promise<EventResult> => {
    const next = { ...row, ...changes };
    const refusal =
      checkOwner(viewer, row, next) ??
      (await checkPerson(tx, viewer, next)) ??
      (await checkTags(tx, viewer, changes.tagIds));
    if (refusal) return refusal;
    return { ok: true, event: await eventStore.save(tx, row, changes, { viewer, origin, action: "update" }) };
  });
}

/** Hides the event rather than erasing it, so it can be undone. */
export async function deleteEvent(
  db: Database,
  viewer: Viewer,
  id: string,
  origin: Origin = FROM_USER,
): Promise<EventResult> {
  return eventStore.withLocked(db, viewer, id, {}, async (tx, row): Promise<EventResult> => {
    const by = { viewer, origin, action: "delete" } as const;
    return { ok: true, event: await eventStore.save(tx, row, { deletedAt: new Date() }, by) };
  });
}

/** Brings a deleted event back, given the version that deleting returned. Refused if anything changed since. */
export async function restoreEvent(
  db: Database,
  viewer: Viewer,
  id: string,
  seenVersion: number,
): Promise<EventResult> {
  const expected = { seen: { version: seenVersion }, state: "deleted" } as const;
  return eventStore.withLocked(db, viewer, id, expected, async (tx, row): Promise<EventResult> => {
    const by = { viewer, origin: FROM_USER, action: "restore" } as const;
    return { ok: true, event: await eventStore.save(tx, row, { deletedAt: null }, by) };
  });
}

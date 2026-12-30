import "server-only";
import { isDeepStrictEqual } from "node:util";
import { and, eq, inArray, sql } from "drizzle-orm";
import { isRepeatDate, moveTo, startDay, type Repeats } from "../../lib/repeats";
import { eventDates, events, type DateChanges, type EventWhen } from "../db/schema";
import type { Tx } from "./activity";

// Single dates of a repeating event. They have no access rules of their own: every way in
// starts from an event that the viewer was already found to have.

/** What is different about one date. A deleted one keeps its changes, in case it is brought back. */
export type DateChange = { deleted: boolean; changes: DateChanges };
export type Dates = Record<string, DateChange>;
export type Series = { when: EventWhen; repeats: Repeats | null; dates: Dates };

// Deleting a tag doesn't touch these, so tags that are gone are left out when reading.
const changesNow = sql`case when d.changes ? 'tagIds'
  then jsonb_set(d.changes, '{tagIds}', (
    select coalesce(jsonb_agg(t.id order by t.id), '[]'::jsonb) from tags t
    where t.household_id = d.household_id and (d.changes -> 'tagIds') ? t.id::text
  ))
  else d.changes
end`;
/** A page can be long, so a list only says whether there is one. */
const withoutPage = sql`(${changesNow}) - 'page' || case when d.changes ? 'page'
  then jsonb_build_object('hasPage', coalesce(d.changes -> 'page' -> 'blocks' <> '[]', d.changes ->> 'page' <> ''))
  else '{}'::jsonb
end`;
const datesWith = (changes: typeof changesNow) => sql<Dates>`(
  select coalesce(
    jsonb_object_agg(to_char(d.date, 'YYYY-MM-DD'), jsonb_build_object('deleted', d.deleted, 'changes', ${changes})),
    '{}'::jsonb
  ) from event_dates d where d.event_id = "events"."id"
)`;

/**
 * For reading along with the event, in one query. Two queries could find the event shared,
 * then read a date changed after it was made private.
 */
export const datesColumn = datesWith(changesNow);
export const datesWithoutPages = datesWith(withoutPage);

export const datesStore = {
  async load(tx: Tx, ids: string[]): Promise<Map<string, Dates>> {
    const rows = await tx.select({ id: events.id, dates: datesColumn }).from(events).where(inArray(events.id, ids));
    return new Map(rows.map((row) => [row.id, row.dates]));
  },
  async save(tx: Tx, event: { id: string; householdId: string }, changes: Record<string, unknown>) {
    const dates = Object.keys(changes);
    if (dates.length === 0) return;
    await tx.delete(eventDates).where(and(eq(eventDates.eventId, event.id), inArray(eventDates.date, dates)));
    const rows = Object.entries(changes as Record<string, DateChange | null>).flatMap(([date, change]) =>
      change ? [{ householdId: event.householdId, eventId: event.id, date, ...change }] : [],
    );
    if (rows.length > 0) await tx.insert(eventDates).values(rows);
  },
};

/** Whether the event still falls on this date, and it wasn't deleted. */
export const hasDate = ({ when, repeats, dates }: Series, date: string) =>
  repeats !== null && isRepeatDate(repeats, startDay(when), date) && !dates[date]?.deleted;

/** An event as it is on one date: the event itself, with that date's own changes on top. */
export const onDate = <T extends { when: EventWhen }>(event: T, date: string, dates: Dates): T => ({
  ...event,
  when: moveTo(event.when, date),
  ...dates[date]?.changes,
});

/** What to save for one date, or null if nothing about it is different any more. */
export function changeFor(deleted: boolean, changes: DateChanges, usual: DateChanges): DateChange | null {
  const own = Object.fromEntries(
    Object.entries(changes).filter(([key, value]) => !isDeepStrictEqual(value, usual[key as keyof DateChanges])),
  );
  return deleted || Object.keys(own).length > 0 ? { deleted, changes: own } : null;
}

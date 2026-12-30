import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { eventDates, events, tasks } from "../db/schema";
import type { Database } from "../db/types";
import { convertOld } from "../page/stored";
import { accessibleTo } from "./access";
import type { Viewer } from "./viewer";

const AT_ONCE = 200;

/**
 * Saves blocks for notes written before pages had them, for whatever this person may see. Notes
 * already open correctly without this, but search and removing the old text will need it. The old
 * text stays, and versions don't change, because nothing anyone wrote has.
 */
export async function convertOldPages(db: Database, viewer: Viewer): Promise<number> {
  let converted = 0;
  for (const [table, original] of [
    [tasks, tasks.notes],
    [events, events.page],
  ] as const) {
    const rows = await db
      .select({ id: table.id, text: original })
      .from(table)
      .where(and(accessibleTo(viewer, table), isNull(table.blocks)))
      .limit(AT_ONCE);
    for (const { id, text } of rows) {
      const saved = await db
        .update(table)
        .set({ ...convertOld(text), updatedAt: sql`${table.updatedAt}` })
        // Only if nobody saved it in the meantime.
        .where(and(eq(table.id, id), accessibleTo(viewer, table), isNull(table.blocks), eq(original, text)))
        .returning({ id: table.id });
      converted += saved.length;
    }
  }

  const dates = await db
    .select({ eventId: eventDates.eventId, date: eventDates.date, text: sql<string>`${eventDates.changes} ->> 'page'` })
    .from(eventDates)
    .innerJoin(events, eq(events.id, eventDates.eventId))
    .where(and(accessibleTo(viewer, events), sql`jsonb_typeof(${eventDates.changes} -> 'page') = 'string'`))
    .limit(AT_ONCE);
  for (const { eventId, date, text } of dates) {
    const page = JSON.stringify({ ...convertOld(text), ...(text && { original: text }) });
    const saved = await db
      .update(eventDates)
      .set({ changes: sql`jsonb_set(${eventDates.changes}, '{page}', ${page}::jsonb)` })
      .where(
        and(
          eq(eventDates.eventId, eventId),
          eq(eventDates.date, date),
          sql`${eventDates.changes} -> 'page' = to_jsonb(${text}::text)`,
        ),
      )
      .returning({ date: eventDates.date });
    converted += saved.length;
  }
  return converted;
}

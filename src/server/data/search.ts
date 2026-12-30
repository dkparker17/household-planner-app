import "server-only";
import { and, desc, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { events, notes, tasks } from "../db/schema";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
import type { Viewer } from "./viewer";

/** An item that has every word somewhere in its title or text. */
export type Found = {
  type: "note" | "task" | "event";
  id: string;
  title: string;
  /** The part of the text around the first of the words, or its beginning. */
  part: string;
  updatedAt: string;
};
export type SearchResult = { ok: true; found: Found[]; more: boolean } | { ok: false; reason: "invalid" };

const BEFORE = 80;
const PART = 300;

const searched = z
  .string()
  .max(200)
  .refine((text) => !text.includes("\0"))
  .transform((text) => [...new Set(text.toLowerCase().split(/\s+/).filter(Boolean))])
  .refine((words) => words.length > 0 && words.length <= 10);

/**
 * Finds notes, tasks and events by the words in them, wherever a word starts or ends. Those with
 * every word in the title come first, then the last changed. Text written for only one date of a
 * repeating event isn't searched.
 */
export async function searchText(db: Database, viewer: Viewer, text: string, limit = 20): Promise<SearchResult> {
  const parsed = searched.safeParse(text);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const words = parsed.data;

  async function search(type: Found["type"], table: typeof notes | typeof tasks | typeof events, body: SQL) {
    const has = (where: SQL) => sql.join(words.map((word) => sql`strpos(lower(${where}), lower(${word}::text)) > 0`), sql` and `);
    const places = sql.join(words.map((word) => sql`nullif(strpos(lower(${body}), lower(${word}::text)), 0)`), sql`, `);
    const inTitle = sql<boolean>`(${has(sql`${table.title}`)})`;
    const rows = await db
      .select({
        id: table.id,
        title: table.title,
        updatedAt: table.updatedAt,
        inTitle,
        part: sql<string>`substring(${body} from greatest(1, least(${places}) - ${BEFORE}::int) for ${PART}::int)`,
      })
      .from(table)
      .where(and(accessibleTo(viewer, table), isNull(table.deletedAt), sql`(${has(sql`${table.title} || chr(10) || ${body}`)})`))
      .orderBy(desc(inTitle), desc(table.updatedAt), table.id)
      .limit(limit + 1);
    return rows.map((row) => ({ type, ...row }));
  }

  const all = (
    await Promise.all([
      search("note", notes, sql`${notes.blocksText}`),
      // Text from before pages had blocks is searched as it was typed, until it is converted.
      search("task", tasks, sql`coalesce(${tasks.blocksText}, ${tasks.notes})`),
      search("event", events, sql`coalesce(${events.blocksText}, ${events.page})`),
    ])
  )
    .flat()
    .sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || b.updatedAt.getTime() - a.updatedAt.getTime());
  return {
    ok: true,
    found: all.slice(0, limit).map(({ inTitle: _, updatedAt, ...item }) => ({ ...item, updatedAt: updatedAt.toISOString() })),
    more: all.length > limit,
  };
}

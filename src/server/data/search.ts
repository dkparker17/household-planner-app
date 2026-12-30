import "server-only";
import { and, desc, isNull, sql, type SQL } from "drizzle-orm";
import { searchWords } from "../../lib/search";
import { dashboards, events, notes, tasks } from "../db/schema";
import { inOrder } from "../db/in-order";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
import { showItems, type LinkedItem } from "./links";
import type { Viewer } from "./viewer";

/** An item that has every word somewhere in its title or text. */
export type Found = {
  type: "note" | "task" | "event" | "dashboard";
  id: string;
  title: string;
  /** The part of the text around the first of the words, or its beginning. */
  part: string;
  updatedAt: string;
};
export type SearchResult = { ok: true; found: Found[]; more: boolean } | { ok: false; reason: "invalid" };

const BEFORE = 80;
const PART = 300;

const EVERYTHING: readonly Found["type"][] = ["note", "task", "event", "dashboard"];
type Options = { limit?: number; types?: readonly Found["type"][] };

/**
 * Finds items by the words in them, wherever a word starts or ends. Finished tasks come last,
 * because a repeating one leaves many. Before them, those with every word in the title come first,
 * then the last changed. Text written for only one date of a repeating event isn't searched.
 */
export async function searchText(
  db: Database,
  viewer: Viewer,
  text: unknown,
  { limit = 20, types = EVERYTHING }: Options = {},
): Promise<SearchResult> {
  const words = typeof text === "string" ? searchWords(text) : null;
  if (!words) return { ok: false, reason: "invalid" };

  type Table = typeof notes | typeof tasks | typeof events | typeof dashboards;
  const search = async (type: Found["type"], table: Table, body: SQL) => {
    if (!types.includes(type)) return [];
    const has = (where: SQL) => sql.join(words.map((word) => sql`strpos(lower(${where}), lower(${word}::text)) > 0`), sql` and `);
    const places = sql.join(words.map((word) => sql`nullif(strpos(lower(${body}), lower(${word}::text)), 0)`), sql`, `);
    const inTitle = sql<boolean>`(${has(sql`${table.title}`)})`;
    const done = type === "task" ? sql<boolean>`(${tasks.completedAt} is not null)` : sql<boolean>`false`;
    const rows = await db
      .select({
        id: table.id,
        title: table.title,
        updatedAt: table.updatedAt,
        inTitle,
        done,
        part: sql<string>`substring(${body} from greatest(1, least(${places}) - ${BEFORE}::int) for ${PART}::int)`,
      })
      .from(table)
      .where(and(accessibleTo(viewer, table), isNull(table.deletedAt), sql`(${has(sql`${table.title} || chr(10) || ${body}`)})`))
      .orderBy(...(type === "task" ? [done] : []), desc(inTitle), desc(table.updatedAt), table.id)
      .limit(limit + 1);
    return rows.map((row) => ({ type, ...row }));
  };

  const all = (
    await inOrder([
      () => search("note", notes, sql`${notes.blocksText}`),
      // Text from before pages had blocks is searched as it was typed, until it is converted.
      () => search("task", tasks, sql`coalesce(${tasks.blocksText}, ${tasks.notes})`),
      () => search("event", events, sql`coalesce(${events.blocksText}, ${events.page})`),
      () => search("dashboard", dashboards, sql`${dashboards.goal} || chr(10) || ${dashboards.blocksText}`),
    ])
  )
    .flat()
    .sort((a, b) => Number(a.done) - Number(b.done) || Number(b.inTitle) - Number(a.inTitle) || b.updatedAt.getTime() - a.updatedAt.getTime());
  return {
    ok: true,
    found: all.slice(0, limit).map(({ inTitle: _, done: __, updatedAt, ...item }) => ({ ...item, updatedAt: updatedAt.toISOString() })),
    more: all.length > limit,
  };
}

/** An item to open, with the part of its text the words are in. The part is empty when the title has them all. */
export type Match = LinkedItem & { part: string };

/** For the box that is on every screen. */
export async function findItems(
  db: Database,
  viewer: Viewer,
  text: unknown,
): Promise<{ ok: true; items: Match[]; more: boolean } | { ok: false; reason: "invalid" }> {
  const result = await searchText(db, viewer, text, { limit: 8 });
  if (!result.ok) return result;
  const words = searchWords(text as string) ?? [];
  const parts = new Map(
    result.found.map(({ id, title, part }) => [id, words.every((word) => title.toLowerCase().includes(word)) ? "" : part]),
  );
  const items = await showItems(db, viewer, [...parts.keys()]); // Checks access again, in case it changed in between.
  return { ok: true, items: items.map((item) => ({ ...item, part: parts.get(item.id) ?? "" })), more: result.more };
}

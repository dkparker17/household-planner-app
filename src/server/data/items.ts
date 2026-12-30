import "server-only";
import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import { activityLog, householdMembers, tags, type Snapshot } from "../db/schema";
import type { Database } from "../db/types";
import type { Block, BlockEdit, SavedPage } from "../../lib/page";
import { LAST_DATE } from "../../lib/repeats";
import { checkPage } from "../page/check";
import { editBlocks } from "../page/stored";
import { accessibleTo, type ItemTable } from "./access";
import { record, type Origin, type Tx } from "./activity";
import { fitPlaces, homeOf, lockPlaces, readPlaces, type HomeKey, type PlaceRefusal } from "./places";
import type { Viewer } from "./viewer";

// The rules every item type shares: find it through the access filter, lock it, check
// the version, save it, log it, undo it. Each type adds its own fields and rules.

type Entry = typeof activityLog.$inferSelect;
type By = { viewer: Viewer; origin: Origin; action: Entry["action"] };

type ItemRow = {
  id: string;
  householdId: string;
  ownerId: string;
  visibility: "private" | "shared";
  version: number;
  deletedAt: Date | null;
  /** Only a repeating event has these: what is different about single dates, by date. */
  dates?: Record<string, unknown>;
};
/**
 * `home` is the dashboard it is in, for this viewer. Only that may leave the server: the column
 * it comes from can point at one that is deleted or hidden.
 */
export type Tagged<Row> = Row & { tagIds: string[]; home?: string | null };

/** Doesn't exist, was deleted, or is private to someone else. Never says which. */
type NotFound = { ok: false; reason: "not_found" };
/** Changed since the caller last saw it. Carries the latest version to show. */
type Conflict<Item> = { ok: false; reason: "conflict"; latest: Item };
/** `unknown_block`: Claude tried to change part of a page that is no longer there. */
type PageRefusal = "page_too_long" | "unknown_block";
/** The refusals any item can get. */
export type ItemRefusal<Item> =
  | NotFound
  | Conflict<Item>
  | { ok: false; reason: "invalid" | "owner_only" | "unknown_tag" | PageRefusal };
/** What a type that can be placed in a dashboard can be refused for as well. */
export type { PlaceRefusal };

// Postgres text can't hold a null character, so refuse it here with a clear answer.
const storable = (s: string) => !s.includes("\0");
/** Input checks for the fields every item has. */
export const itemFields = {
  title: z.string().trim().min(1).max(200).refine(storable),
  /** Checked here, so only a valid page can come out, with its version and plain text. */
  page: z.array(z.unknown()).transform((blocks, context): SavedPage => {
    const result = checkPage(blocks);
    if (result.ok) return result.page;
    context.addIssue({ code: "custom", message: result.reason });
    return z.NEVER;
  }),
  /** Changes to parts of the page. The page they give is checked as a whole. */
  edits: z
    .array(
      z.strictObject({
        action: z.enum(["replace", "insert_after", "remove"]),
        id: z.string().nullable(),
        blocks: z.array(z.custom<Block>((block) => typeof block === "object" && block !== null)),
      }),
    )
    .min(1),
  visibility: z.enum(["private", "shared"]),
  /** The full set, not additions. Sorted, so the same tags always look the same. */
  tagIds: z
    .array(z.uuid())
    .max(20)
    .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))].sort()),
};
/** The dashboard to put it in, or null to take it out. */
export const homeField = z.uuid().toLowerCase().nullable();
/** An item's page as it leaves the server. */
export type ItemPage = {
  page: Block[];
  pageFormat: number;
  /** The text it was converted from, to compare with. Empty for anything newer. */
  original: string;
};
export const toItemPage = ({ blocks, blocksFormat }: SavedPage, original: string): ItemPage => ({
  page: blocks,
  pageFormat: blocksFormat,
  original,
});
/** A day with no time, such as "2027-01-14". */
export const plainDate = z.iso.date().refine((d) => d >= "2000-01-01" && d <= LAST_DATE);
/** A time on the clock, such as "14:30". */
export const plainTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const itemId = z.uuid();
const versionNumber = z.int().positive();

/** Longer than any calendar view, short enough that one request can't ask for everything. */
const MAX_DAYS = 100;
export type Days = { from: string; to: string };
/** First and last day, both included. */
export const dayRange = z
  .strictObject({ from: plainDate, to: plainDate })
  .refine(({ from, to }) => from <= to && Date.parse(to) - Date.parse(from) <= MAX_DAYS * 86_400_000);

/** Why input was refused. A page that is too long gets its own answer, because the person can fix it. */
export const refuseInput = (error: z.ZodError) => ({
  ok: false as const,
  reason: error.issues.some(({ message }) => message === "too_long") ? ("page_too_long" as const) : ("invalid" as const),
});

/** Turns edits to parts of a page into the whole page. Call it with the item locked, so nothing is lost. */
export function withEdits<T extends { page?: SavedPage; edits?: BlockEdit[] }>(
  { edits, ...changes }: T,
  current: Block[],
): { ok: true; changes: Omit<T, "edits"> } | { ok: false; reason: PageRefusal | "invalid" } {
  if (!edits) return { ok: true, changes };
  const blocks = editBlocks(current, edits);
  if (!blocks) return { ok: false, reason: "unknown_block" };
  const result = checkPage(blocks);
  if (!result.ok) return { ok: false, reason: result.reason === "too_long" ? "page_too_long" : "invalid" };
  return { ok: true, changes: { ...changes, page: result.page } };
}

/** A field set to undefined means "leave it alone", never "clear it". */
export function onlyGiven<T extends object>(changes: T): T {
  return Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) as T;
}

type Kind<Row extends ItemRow, Item> = {
  type: Entry["itemType"];
  table: ItemTable;
  /** The table that pairs this type with tags, and the name of its item column. */
  tagPairs: { table: PgTable & { tagId: PgColumn }; itemKey: string };
  /** The type's own fields to log. The ones every item has are always logged. */
  fields: readonly (keyof Row & string)[];
  /**
   * For a type with `dates`. They are part of the item, so changing one raises the item's
   * version. When saving, null means that date is no longer different.
   */
  dates?: {
    load: (tx: Tx, itemIds: string[]) => Promise<Map<string, Row["dates"]>>;
    save: (tx: Tx, row: Row, changes: Record<string, unknown>) => Promise<void>;
  };
  /** The column with text from before pages had blocks, for a type that is old enough to have one. */
  original?: keyof Row & string;
  /** The column that says which dashboard it is in, for a type that can be in one. */
  home?: HomeKey;
  /** What leaves the server. */
  toItem: (row: Tagged<Row>) => Item;
};

/** Applies changes to single dates. Null takes one away. */
const withDates = (dates: Record<string, unknown> = {}, changes: Record<string, unknown>) =>
  Object.fromEntries(Object.entries({ ...dates, ...changes }).filter(([, value]) => value !== null));

/** The shared rules, applied to one item type. */
export function itemStore<Row extends ItemRow, Item>(kind: Kind<Row, Item>) {
  type Changes = Partial<Omit<Tagged<Row>, "dates" | "home">> & { dates?: Record<string, unknown> };
  const { type } = kind;
  const table: ItemTable = kind.table;
  const pairs: PgTable = kind.tagPairs.table;
  const pairTag = kind.tagPairs.table.tagId;
  const pairItem = getTableColumns(pairs)[kind.tagPairs.itemKey];
  const logged = [...kind.fields, "visibility", "deletedAt", "tagIds"] as (keyof Tagged<Row> & string)[];

  const pick = (row: Partial<Tagged<Row>>, keys: typeof logged): Snapshot =>
    Object.fromEntries(keys.map((key) => [key, row[key]]));
  /** Only the dates that changed, so the log doesn't repeat all the others each time. */
  const pickDates = (row: Row, changes: Record<string, unknown>) => ({
    dates: Object.fromEntries(Object.keys(changes).map((date) => [date, row.dates?.[date] ?? null])),
  });

  const pointer = (row: Row) => (kind.home ? ((row as Record<string, unknown>)[kind.home] as string | null) : null);
  async function withHome(tx: Tx, viewer: Viewer, rows: Tagged<Row>[]): Promise<Tagged<Row>[]> {
    if (!rows.some(pointer)) return rows.map((row) => ({ ...row, home: null }));
    const places = await readPlaces(tx, viewer);
    return rows.map((row) => ({ ...row, home: homeOf(places, kind.home!, pointer(row)) }));
  }

  async function addTags(tx: Tx, { householdId, id }: ItemRow, tagIds: string[]) {
    if (tagIds.length === 0) return;
    await tx.insert(pairs).values(tagIds.map((tagId) => ({ householdId, [kind.tagPairs.itemKey]: id, tagId })));
  }

  const store = {
    type,
    home: kind.home,

    toItem(row: Tagged<Row>): Item {
      return kind.toItem(row);
    },

    /**
     * Locks every one of these the viewer may use, always in the same order, so two
     * people can't block each other. Includes deleted ones.
     */
    async lockAll(tx: Tx, viewer: Viewer, ids: string[]): Promise<Row[]> {
      if (ids.length === 0) return [];
      const rows = await tx
        .select()
        .from(table as PgTable)
        .where(and(inArray(table.id, ids), accessibleTo(viewer, table)))
        .orderBy(asc(table.id))
        .for("update");
      return rows as Row[];
    },

    /** Adds each item's tags, dates and home. Call it after locking: a query that waited for the lock would return the ones from before it. */
    async withTags(tx: Tx, viewer: Viewer, rows: Row[]): Promise<Tagged<Row>[]> {
      if (rows.length === 0) return [];
      const found = await tx
        .select({ itemId: pairItem, tagId: pairTag })
        .from(pairs)
        .where(inArray(pairItem, rows.map((row) => row.id)))
        .orderBy(asc(pairTag));
      const dates = await kind.dates?.load(tx, rows.map((row) => row.id));
      const tagged = rows.map((row) => ({
        ...row,
        ...(dates && { dates: dates.get(row.id) }),
        tagIds: found.filter((pair) => pair.itemId === row.id).map((pair) => pair.tagId as string),
      }));
      return withHome(tx, viewer, tagged);
    },

    /**
     * Finds an item the viewer may use and locks it until the transaction ends. If
     * someone else is changing it, this waits, then Postgres applies the access
     * filter again to the new state.
     */
    async lock(tx: Tx, viewer: Viewer, id: string, state: "current" | "deleted") {
      const rows = await tx
        .select()
        .from(table as PgTable)
        .where(
          and(
            eq(table.id, id),
            accessibleTo(viewer, table),
            state === "current" ? isNull(table.deletedAt) : isNotNull(table.deletedAt),
          ),
        )
        .for("update");
      const [row] = await store.withTags(tx, viewer, rows as Row[]);
      return row as Tagged<Row> | undefined;
    },

    /**
     * Every change to an existing item goes through here: lock it, check it, then `change` it.
     * `seen` holds the version the caller was looking at. Leaving `seen` out skips that check, so
     * it is a separate object: a request that forgets its version is refused, not let through.
     * `places` is for a change to where the item is, or to who can see it, which can affect that.
     */
    async withLocked<R>(
      db: Database,
      viewer: Viewer,
      id: string,
      { seen, state = "current", places = false }: { seen?: { version: number }; state?: "current" | "deleted"; places?: boolean },
      change: (tx: Tx, row: Tagged<Row>) => Promise<R>,
    ): Promise<R | NotFound | Conflict<Item> | { ok: false; reason: "invalid" }> {
      if (!itemId.safeParse(id).success || (seen && !versionNumber.safeParse(seen.version).success)) {
        return { ok: false, reason: "invalid" };
      }
      return db.transaction(async (tx) => {
        if (places) await lockPlaces(tx, viewer);
        const row = await store.lock(tx, viewer, id, state);
        if (!row) return { ok: false, reason: "not_found" };
        if (seen && row.version !== seen.version) return { ok: false, reason: "conflict", latest: store.toItem(row) };
        return change(tx, row);
      });
    },

    /**
     * The only way a new item is added, so none can be saved without being logged. It belongs to the
     * person adding it, except the next one of a repeating task, which keeps its owner.
     */
    async insert(
      tx: Tx,
      values: Record<string, unknown>,
      tagIds: string[],
      by: Omit<By, "action">,
      ownerId = by.viewer.userId,
    ): Promise<Item> {
      const owner = { householdId: by.viewer.householdId, ownerId };
      const [saved] = await tx
        .insert(table as PgTable)
        .values({ ...values, ...owner })
        .returning();
      const [row] = await withHome(tx, by.viewer, [{ ...(saved as Row), tagIds }]);
      await addTags(tx, row, tagIds);
      await record(tx, by.viewer, by.origin, {
        action: "create",
        itemType: type,
        itemId: row.id,
        itemOwnerId: row.ownerId,
        visibility: row.visibility,
        version: row.version,
        before: {},
        after: pick(row, logged),
      });
      return store.toItem(row);
    },

    /** The only way an existing item changes. Expects a row that `lock` or `lockAll` returned. */
    async save(tx: Tx, row: Tagged<Row>, changes: Changes, by: By): Promise<Item> {
      const { tagIds, dates, ...values } = changes;
      if (dates) await kind.dates!.save(tx, row, dates);
      if (tagIds) {
        await tx.delete(pairs).where(eq(pairItem, row.id));
        await addTags(tx, row, tagIds);
      }
      const [saved] = await tx
        .update(table as PgTable)
        .set({ ...values, version: row.version + 1 })
        .where(eq(table.id, row.id)) // Already checked and locked.
        .returning();
      const [next] = await withHome(tx, by.viewer, [
        {
          ...(saved as Row),
          ...(kind.dates && { dates: withDates(row.dates, dates ?? {}) }),
          tagIds: tagIds ?? row.tagIds,
        },
      ]);
      const changed = logged.filter((key) => JSON.stringify(row[key]) !== JSON.stringify(next[key]));
      await record(tx, by.viewer, by.origin, {
        action: by.action,
        itemType: type,
        itemId: row.id,
        itemOwnerId: row.ownerId,
        // Private on either side of the change means the entry could reveal something private.
        visibility: row.visibility === "private" || next.visibility === "private" ? "private" : "shared",
        version: next.version,
        before: { ...pick(row, changed), ...(dates && pickDates(row, dates)) },
        after: { ...pick(next, changed), ...(dates && pickDates(next, dates)) },
      });
      return store.toItem(next);
    },

    /** What points at these dashboards, whoever can see it. Only for locking, so never send it out. */
    async idsIn(tx: Tx, dashboardIds: string[]): Promise<string[]> {
      if (!kind.home || dashboardIds.length === 0) return [];
      const home = getTableColumns(table as PgTable)[kind.home];
      const rows = await tx.select({ id: table.id }).from(table as PgTable).where(inArray(home, dashboardIds));
      return rows.map((row) => row.id as string);
    },

    /**
     * Takes the shared items out of a dashboard that turned private. The other person's private
     * ones only stop showing in it, because changing those would tell each about the other.
     */
    async takeOutShared(tx: Tx, dashboardId: string, by: By) {
      if (!kind.home) return;
      const home = getTableColumns(table as PgTable)[kind.home];
      const isIn = and(eq(home, dashboardId), eq(table.visibility, "shared"), eq(table.householdId, by.viewer.householdId));
      // Nothing is done to a deleted item that anyone could see, so its version stays, and undoing the deletion still works.
      await tx
        .update(table as PgTable)
        .set({ [kind.home]: null, updatedAt: sql`updated_at` })
        .where(and(isIn, isNotNull(table.deletedAt)));
      const rows = await tx.select().from(table as PgTable).where(isIn).orderBy(asc(table.id)).for("update");
      for (const row of await store.withTags(tx, by.viewer, rows as Row[])) {
        await store.save(tx, row, { [kind.home]: null } as Changes, by);
      }
    },

    /** The oldest value of each field these entries touched. `made` is in version order. */
    changesToUndo(row: Tagged<Row>, made: Entry[]): Changes {
      if (made[0].action === "create") return { deletedAt: row.deletedAt ?? new Date() } as Changes;
      const oldestLast = made.map((entry) => entry.before).reverse();
      const before: Snapshot = Object.assign({}, ...oldestLast);
      // Each entry only has the dates it changed, so join them instead of keeping one entry's.
      if ("dates" in before) before.dates = Object.assign({}, ...oldestLast.map((entry) => entry.dates));
      // The log keeps times as text. Plain dates are text in the table too, so they stay as they are.
      for (const [key, column] of Object.entries(getTableColumns(table as PgTable))) {
        if (key in before && column.dataType === "date") {
          before[key] = typeof before[key] === "string" ? new Date(before[key]) : null;
        }
      }
      // From before pages had blocks. Without any, the page is converted from this text again.
      if (kind.original && kind.original in before) Object.assign(before, { blocks: null, blocksFormat: null, blocksText: null });
      return before as Changes;
    },
  };
  return store;
}
type ItemStore<Item> = ReturnType<typeof itemStore<ItemRow, Item>>;

/** Only the owner may change who can see an item. */
export function checkOwner(viewer: Viewer, row: ItemRow, next: Pick<ItemRow, "visibility">) {
  return next.visibility !== row.visibility && row.ownerId !== viewer.userId
    ? { ok: false as const, reason: "owner_only" as const }
    : null;
}

export async function isMember(db: Pick<Database, "select">, viewer: Viewer, userId: string): Promise<boolean> {
  const [member] = await db
    .select({ userId: householdMembers.userId })
    .from(householdMembers)
    .where(and(eq(householdMembers.householdId, viewer.householdId), eq(householdMembers.userId, userId)));
  return member !== undefined;
}

/** Which of these tags belong to this household. Stops anyone deleting them until this save finishes. */
export async function lockTags(tx: Tx, viewer: Viewer, tagIds: string[]): Promise<string[]> {
  if (tagIds.length === 0) return [];
  const found = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.householdId, viewer.householdId), inArray(tags.id, tagIds)))
    .orderBy(asc(tags.id))
    .for("key share");
  return found.map((tag) => tag.id);
}

/**
 * Checks the tags belong to this household. Call it before changing an item's tags,
 * so that two people can't each end up waiting for the other.
 */
export async function checkTags(tx: Tx, viewer: Viewer, tagIds: string[] = []) {
  const found = await lockTags(tx, viewer, tagIds);
  return found.length === tagIds.length ? null : { ok: false as const, reason: "unknown_tag" as const };
}

/** What a chat message did to one item. Changes approved after an earlier undo can still be undone, so start after the last one. */
export const sinceUndo = (entries: Entry[]) =>
  entries.slice(entries.findLastIndex((entry) => entry.action === "undo") + 1);

/** Every change adds one to the version, so a gap or a higher number means someone else changed it. */
export const isUntouched = (made: Entry[], version: number) =>
  made.every((entry, i) => entry.version === version - (made.length - 1 - i));

export type BatchUndo<Item> =
  | {
      ok: true;
      /** Items that are back as they were. One the batch created is removed again. */
      undone: string[];
      /** Left alone. `latest` is the item as it is now, if the viewer can still see it. */
      skipped: { id: string; latest: Item | null }[];
    }
  | { ok: false; reason: "invalid" | "not_found" };

/**
 * Reverses every change made from one chat message, for the person who sent it.
 * An item that anything else has changed since is skipped, so nobody's work is lost.
 * Pass every item type's store, always in the same order.
 */
export async function undoItems<Item>(
  db: Database,
  viewer: Viewer,
  batchId: string,
  stores: ItemStore<Item>[],
): Promise<BatchUndo<Item>> {
  if (!z.uuid().safeParse(batchId).success) return { ok: false, reason: "invalid" };
  const inBatch = and(
    eq(activityLog.batchId, batchId),
    eq(activityLog.householdId, viewer.householdId),
    eq(activityLog.actorId, viewer.userId),
    inArray(activityLog.itemType, stores.map((store) => store.type)),
  );

  return db.transaction(async (tx): Promise<BatchUndo<Item>> => {
    await lockPlaces(tx, viewer);
    const items = await tx
      .selectDistinct({ type: activityLog.itemType, id: activityLog.itemId })
      .from(activityLog)
      .where(inBatch);
    if (items.length === 0) return { ok: false, reason: "not_found" };

    // Lock every item first, always in the same order, so two undos can't block each other.
    const groups = [];
    const inType = (type: Entry["itemType"]) => items.filter((item) => item.type === type).map((item) => item.id).sort();
    for (const store of stores) {
      const ids = inType(store.type);
      // A dashboard that turns private again takes some of these out.
      const inside = await store.idsIn(tx, inType("dashboard"));
      const locked = await store.lockAll(tx, viewer, [...ids, ...inside]);
      groups.push({ store, ids, locked: locked.filter((row) => ids.includes(row.id)) });
    }
    // Read after locking, so a second press sees what the first one did.
    const entries = await tx.select().from(activityLog).where(inBatch).orderBy(asc(activityLog.version));

    const undone: string[] = [];
    const skipped: { id: string; latest: Item | null }[] = [];
    const restore: { store: ItemStore<Item>; row: Tagged<ItemRow>; changes: Partial<Tagged<ItemRow>> }[] = [];
    for (const { store, ids, locked } of groups) {
      const rows = await store.withTags(tx, viewer, locked);
      for (const id of ids) {
        const all = entries.filter((entry) => entry.itemType === store.type && entry.itemId === id);
        const made = sinceUndo(all);
        if (made.length === 0) {
          undone.push(id); // Already done by an earlier press.
          continue;
        }
        const row = rows.find((found) => found.id === id);
        if (!row) {
          skipped.push({ id, latest: null });
          continue;
        }
        if (!isUntouched(made, row.version)) {
          skipped.push({ id, latest: row.deletedAt ? null : store.toItem(row) });
          continue;
        }
        restore.push({ store, row, changes: store.changesToUndo(row, made) });
      }
    }

    fitPlaces(
      await readPlaces(tx, viewer),
      restore.map(({ store, row, changes }) => ({ type: store.type, key: store.home, row, changes })),
    );

    // Deleting a tag doesn't change an item's version, so a tag to put back may be gone.
    const wanted = [...new Set(restore.flatMap(({ changes }) => changes.tagIds ?? []))];
    const kept = new Set(await lockTags(tx, viewer, wanted));

    // A person pressed the button, so the undo is theirs, not Claude's.
    const by = { viewer, origin: { source: "user", batchId }, action: "undo" } as const;
    for (const { store, row, changes } of restore) {
      const tagIds = changes.tagIds?.filter((id) => kept.has(id));
      await store.save(tx, row, tagIds ? { ...changes, tagIds } : changes, by);
      undone.push(row.id);
    }
    for (const { store, row, changes } of restore) {
      if (store.type !== "dashboard" || row.visibility !== "shared" || changes.visibility !== "private") continue;
      for (const each of stores) await each.takeOutShared(tx, row.id, by);
    }
    return { ok: true, undone, skipped };
  });
}

import "server-only";
import { and, asc, desc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { EXCERPT } from "../../lib/page";
import { notes, noteTags } from "../db/schema";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
import { FROM_USER, type Origin } from "./activity";
import {
  checkOwner,
  checkTags,
  itemFields,
  itemStore,
  onlyGiven,
  refuseInput,
  toItemPage,
  withEdits,
  type ItemPage,
  type ItemRefusal,
  type Tagged,
} from "./items";
import type { Viewer } from "./viewer";

type Row = typeof notes.$inferSelect;

/** What leaves the server. Household and deletion details stay behind. */
export type Note = Pick<Row, "id" | "ownerId" | "visibility" | "title" | "version"> &
  ItemPage & { tagIds: string[]; updatedAt: string };

/** A note in a list, with how its text begins. The whole page is loaded only when the note is opened. */
export type NoteSummary = Omit<Note, keyof ItemPage> & { excerpt: string };

export type NoteRefusal = ItemRefusal<Note>;
export type NoteResult = { ok: true; note: Note } | NoteRefusal;

const { edits, ...fields } = itemFields;
// Strict, so a caller that sends an owner or household is refused rather than ignored.
const newNote = z.strictObject({ ...fields, page: fields.page.prefault([]), tagIds: fields.tagIds.default([]) });
const noteChanges = z.strictObject({ ...fields, edits }).partial().transform(onlyGiven);
const noteId = z.uuid();

export type NewNote = z.input<typeof newNote>;
export type NoteChanges = z.input<typeof noteChanges>;

const tagIdsColumn = sql<string[]>`(
  select coalesce(json_agg(tag_id order by tag_id), '[]'::json) from note_tags where note_id = "notes"."id"
)`;

function toNote(row: Tagged<Row>): Note {
  const { id, ownerId, visibility, title, version, tagIds } = row;
  return { id, ownerId, visibility, title, ...toItemPage(row, ""), version, tagIds, updatedAt: row.updatedAt.toISOString() };
}

/** Every note the viewer may see, the last changed first. */
export async function listNotes(db: Database, viewer: Viewer): Promise<NoteSummary[]> {
  const rows = await db
    .select({
      id: notes.id,
      ownerId: notes.ownerId,
      visibility: notes.visibility,
      title: notes.title,
      version: notes.version,
      updatedAt: notes.updatedAt,
      excerpt: sql<string>`left(${notes.blocksText}, ${EXCERPT}::int)`,
      tagIds: tagIdsColumn,
    })
    .from(notes)
    .where(and(accessibleTo(viewer, notes), isNull(notes.deletedAt)))
    .orderBy(desc(notes.updatedAt), asc(notes.id));
  return rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }));
}

export async function getNote(db: Database, viewer: Viewer, id: string): Promise<NoteResult> {
  if (!noteId.safeParse(id).success) return { ok: false, reason: "invalid" };
  const [row] = await db
    .select({ ...getTableColumns(notes), tagIds: tagIdsColumn })
    .from(notes)
    .where(and(eq(notes.id, id), accessibleTo(viewer, notes), isNull(notes.deletedAt)));
  return row ? { ok: true, note: toNote(row) } : { ok: false, reason: "not_found" };
}

export const noteStore = itemStore<Row, Note>({
  type: "note",
  table: notes,
  tagPairs: { table: noteTags, itemKey: "noteId" },
  fields: ["title", "blocks", "blocksFormat", "blocksText"],
  toItem: toNote,
});

export async function createNote(
  db: Database,
  viewer: Viewer,
  input: NewNote,
  origin: Origin = FROM_USER,
): Promise<NoteResult> {
  const parsed = newNote.safeParse(input);
  if (!parsed.success) return refuseInput(parsed.error);
  const { tagIds, page, ...values } = parsed.data;
  return db.transaction(async (tx): Promise<NoteResult> => {
    const refusal = await checkTags(tx, viewer, tagIds);
    if (refusal) return refusal;
    return { ok: true, note: await noteStore.insert(tx, { ...values, ...page }, tagIds, { viewer, origin }) };
  });
}

export async function updateNote(
  db: Database,
  viewer: Viewer,
  id: string,
  seenVersion: number,
  input: NoteChanges,
  origin: Origin = FROM_USER,
): Promise<NoteResult> {
  const parsed = noteChanges.safeParse(input);
  if (!parsed.success) return refuseInput(parsed.error);
  return noteStore.withLocked(db, viewer, id, { seen: { version: seenVersion } }, async (tx, row): Promise<NoteResult> => {
    const edited = withEdits(parsed.data, row.blocks);
    if (!edited.ok) return edited;
    const { page, ...rest } = edited.changes;
    const changes = { ...rest, ...page };
    const refusal = checkOwner(viewer, row, { ...row, ...changes }) ?? (await checkTags(tx, viewer, changes.tagIds));
    if (refusal) return refusal;
    return { ok: true, note: await noteStore.save(tx, row, changes, { viewer, origin, action: "update" }) };
  });
}

/** Hides the note rather than erasing it, so it can be undone. */
export async function deleteNote(
  db: Database,
  viewer: Viewer,
  id: string,
  origin: Origin = FROM_USER,
): Promise<NoteResult> {
  return noteStore.withLocked(db, viewer, id, {}, async (tx, row): Promise<NoteResult> => {
    const by = { viewer, origin, action: "delete" } as const;
    return { ok: true, note: await noteStore.save(tx, row, { deletedAt: new Date() }, by) };
  });
}

/** Undoes a deletion, given the version it returned. Refused if anything has changed since. */
export async function restoreNote(db: Database, viewer: Viewer, id: string, seenVersion: number): Promise<NoteResult> {
  const expected = { seen: { version: seenVersion }, state: "deleted" } as const;
  return noteStore.withLocked(db, viewer, id, expected, async (tx, row): Promise<NoteResult> => {
    const by = { viewer, origin: FROM_USER, action: "restore" } as const;
    return { ok: true, note: await noteStore.save(tx, row, { deletedAt: null }, by) };
  });
}

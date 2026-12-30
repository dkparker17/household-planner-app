import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { TAG_COLORS } from "../../lib/tag-colors";
import { tags } from "../db/schema";
import type { Database } from "../db/types";
import type { Viewer } from "./viewer";

// Tags belong to the household, so either person can change them. They grant no access,
// and nothing here says how many items use a tag, because some may be private.

export type Tag = Pick<typeof tags.$inferSelect, "id" | "name" | "color">;
export type TagRefusal = { ok: false; reason: "invalid" | "not_found" | "name_taken" };
export type TagResult = { ok: true; tag: Tag } | TagRefusal;

const newTag = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .refine((s) => !s.includes("\0")),
  color: z.enum(TAG_COLORS),
});
const tagChanges = newTag.partial().refine((changes) => changes.name !== undefined || changes.color !== undefined);
const tagId = z.uuid();

export type NewTag = z.input<typeof newTag>;

const columns = { id: tags.id, name: tags.name, color: tags.color };
const inHousehold = (viewer: Viewer) => eq(tags.householdId, viewer.householdId);

export async function listTags(db: Database, viewer: Viewer): Promise<Tag[]> {
  return db.select(columns).from(tags).where(inHousehold(viewer)).orderBy(sql`lower(${tags.name})`, asc(tags.id));
}

/**
 * The database decides whether a name is taken, so two people adding it at once can't both succeed.
 * In a transaction of its own, because a refusal would end the one around it.
 */
async function unlessNameTaken(db: Database, save: (tx: Database) => Promise<Tag[]>): Promise<TagResult> {
  try {
    const [tag] = await db.transaction(save);
    return tag ? { ok: true, tag } : { ok: false, reason: "not_found" };
  } catch (error) {
    const cause = error instanceof Error ? (error.cause as { constraint?: string } | undefined) : undefined;
    if (cause?.constraint === "tags_household_name_unique") return { ok: false, reason: "name_taken" };
    throw error;
  }
}

export async function createTag(db: Database, viewer: Viewer, input: NewTag): Promise<TagResult> {
  const parsed = newTag.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  return unlessNameTaken(db, (tx) =>
    tx
      .insert(tags)
      .values({ ...parsed.data, householdId: viewer.householdId })
      .returning(columns),
  );
}

/** The household's tag with this name, created if there is none. For use inside a transaction. */
export async function findOrCreateTag(tx: Database, viewer: Viewer, input: string): Promise<TagResult> {
  const parsed = newTag.shape.name.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const name = parsed.data;
  const existing = await listTags(tx, viewer);
  const same = (tag: Tag) => tag.name.toLowerCase() === name.toLowerCase();
  const found = existing.find(same);
  if (found) return { ok: true, tag: found };
  // The color used least, so tags stay easy to tell apart.
  const uses = (color: string) => existing.filter((tag) => tag.color === color).length;
  const color = TAG_COLORS.reduce((best, next) => (uses(next) < uses(best) ? next : best));
  const [made] = await tx
    .insert(tags)
    .values({ name, color, householdId: viewer.householdId })
    .onConflictDoNothing() // A refused insert would end the whole transaction.
    .returning(columns);
  const tag = made ?? (await listTags(tx, viewer)).find(same); // The other person added it a moment ago.
  return tag ? { ok: true, tag } : { ok: false, reason: "invalid" };
}

export async function updateTag(
  db: Database,
  viewer: Viewer,
  id: string,
  input: Partial<NewTag>,
): Promise<TagResult> {
  const parsed = tagChanges.safeParse(input);
  if (!parsed.success || !tagId.safeParse(id).success) return { ok: false, reason: "invalid" };
  return unlessNameTaken(db, (tx) =>
    tx
      .update(tags)
      .set(parsed.data)
      .where(and(eq(tags.id, id), inHousehold(viewer)))
      .returning(columns),
  );
}

/** Permanent. Also takes the tag off every task, but never changes the tasks themselves. */
export async function deleteTag(db: Database, viewer: Viewer, id: string): Promise<TagResult> {
  if (!tagId.safeParse(id).success) return { ok: false, reason: "invalid" };
  const [tag] = await db
    .delete(tags)
    .where(and(eq(tags.id, id), inHousehold(viewer)))
    .returning(columns);
  return tag ? { ok: true, tag } : { ok: false, reason: "not_found" };
}

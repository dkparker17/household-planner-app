import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { dashboards, households } from "../db/schema";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
import type { Tx } from "./activity";
import type { Viewer } from "./viewer";

// Where items are placed: a task or event in its home dashboard, a dashboard in its parent.
//
// Deleting or hiding a dashboard doesn't touch what is in it. The item keeps pointing at it, and
// the pointer is followed only as far as the viewer may see. So undoing puts everything back
// exactly, and nobody learns that a hidden dashboard exists.

/** The column that says where an item is. */
export type HomeKey = "dashboardId" | "parentId";
type Place = Pick<typeof dashboards.$inferSelect, "id" | "parentId" | "ownerId" | "visibility" | "deletedAt">;
/** Every dashboard the viewer may see, deleted ones too. The others are simply missing. */
export type Places = Map<string, Place>;

/**
 * Only one change at a time to where a household's things are. Without it, two people could each
 * put one dashboard inside the other and make a loop, or fill a dashboard while it turns private.
 * Take it before locking any item, so nobody waits in a circle.
 */
export async function lockPlaces(tx: Tx, viewer: Viewer) {
  await tx.select({ id: households.id }).from(households).where(eq(households.id, viewer.householdId)).for("no key update");
}

export async function readPlaces(db: Pick<Database, "select">, viewer: Viewer): Promise<Places> {
  const rows = await db
    .select({
      id: dashboards.id,
      parentId: dashboards.parentId,
      ownerId: dashboards.ownerId,
      visibility: dashboards.visibility,
      deletedAt: dashboards.deletedAt,
    })
    .from(dashboards)
    .where(accessibleTo(viewer, dashboards));
  return new Map(rows.map((row) => [row.id, row]));
}

/** The dashboards from this one upward, as far as the viewer may see. Stops if it comes round again. */
function* upFrom(places: Places, id: string | null) {
  const seen = new Set<string>();
  for (let at = id; at !== null && !seen.has(at); ) {
    const place = places.get(at);
    if (!place) return;
    yield place;
    seen.add(at);
    at = place.parentId;
  }
}

/**
 * Where an item is for this viewer, or null. A dashboard inside a deleted one counts as inside the
 * next one up. A task or event in a deleted one is in none.
 */
export function homeOf(places: Places, key: HomeKey, id: string | null): string | null {
  for (const place of upFrom(places, id)) {
    if (!place.deletedAt) return place.id;
    if (key === "dashboardId") return null;
  }
  return null;
}

/** The same for a task or event, inside a query. */
export const homeColumn = (viewer: Viewer, dashboardId: PgColumn) =>
  sql<string | null>`(select ${dashboards.id} from ${dashboards} where ${and(
    eq(dashboards.id, dashboardId),
    accessibleTo(viewer, dashboards),
    isNull(dashboards.deletedAt),
  )})`;

const isInside = (places: Places, id: string, other: string) => [...upFrom(places, id)].some((place) => place.id === other);

export type PlaceRefusal = {
  ok: false;
  reason: /** Doesn't exist, was deleted, or is private to someone else. Never says which. */
  | "unknown_dashboard"
    /** A shared item can't be in a private dashboard. To share one that is, take it out in the same change. */
    | "private_dashboard"
    | "inside_itself";
};
type Next = { id?: string; visibility: "private" | "shared" } & { [key in HomeKey]?: string | null };

/**
 * Checks where an item will be. `chosen` is whether this change says where. Call it with
 * `lockPlaces` held. Returns what else to save, if the pointer has to change too.
 */
export async function checkPlace(
  tx: Tx,
  viewer: Viewer,
  key: HomeKey,
  next: Next,
  chosen: boolean,
  before?: { visibility: "private" | "shared"; home: string | null },
): Promise<PlaceRefusal | { ok: true; changes: { [key in HomeKey]?: string | null } }> {
  const fine = { ok: true, changes: {} } as const;
  const id = next[key] ?? null;
  const sharing = next.visibility === "shared" && before?.visibility === "private";
  if (id === null || (!chosen && !sharing)) return fine;
  const places = await readPlaces(tx, viewer);
  const place = places.get(id);

  if (chosen) {
    if (!place || place.deletedAt) return { ok: false, reason: "unknown_dashboard" };
    if (key === "parentId" && next.id && isInside(places, id, next.id)) return { ok: false, reason: "inside_itself" };
    return next.visibility === "shared" && place.visibility === "private" ? { ok: false, reason: "private_dashboard" } : fine;
  }
  const home = before?.home ?? null;
  if (home && places.get(home)?.visibility === "private") return { ok: false, reason: "private_dashboard" };
  // It points at a private dashboard that is deleted, or hidden from this person. Nothing to ask about.
  return place?.visibility === "shared" ? fine : { ok: true, changes: { [key]: home } };
}

type Undo = { type: string; key?: HomeKey; row: Next & { id: string }; changes: Partial<Next> & { deletedAt?: Date | null } };

/**
 * Undoing can bring back a place that no longer works: private by now, or inside itself. Then the
 * item goes in none. Changes `undos`. They are judged together, as everything will be afterwards.
 */
export function fitPlaces(places: Places, undos: Undo[]) {
  for (const { type, row, changes } of undos) {
    const place = type === "dashboard" && places.get(row.id);
    if (!place) continue;
    const { parentId = place.parentId, visibility = place.visibility, deletedAt = place.deletedAt } = changes;
    places.set(row.id, { ...place, parentId, visibility, deletedAt });
  }
  for (const { key, row, changes } of undos) {
    if (!key || !(key in changes || "visibility" in changes)) continue;
    const next = { ...row, ...changes };
    const id = next[key];
    if (!id) continue;
    const place = places.get(id);
    const hidden = key in changes && !place;
    const exposed = next.visibility === "shared" && place?.visibility !== "shared";
    if (!hidden && !exposed && !(key === "parentId" && isInside(places, id, row.id))) continue;
    changes[key] = null;
    if (key === "parentId") places.set(row.id, { ...places.get(row.id)!, parentId: null });
  }
}

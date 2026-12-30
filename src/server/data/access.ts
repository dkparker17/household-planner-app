import "server-only";
import { and, eq, or, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Database } from "../db/types";
import type { Viewer } from "./viewer";

/** The columns every item table has. */
export type ItemTable = PgTable &
  Record<"id" | "householdId" | "ownerId" | "visibility" | "version" | "deletedAt", PgColumn>;

/** The permission rule for items. Every query that reads or changes one goes through it. */
export const accessibleTo = (viewer: Viewer, table: ItemTable) =>
  and(
    eq(table.householdId, viewer.householdId),
    or(eq(table.visibility, "shared"), eq(table.ownerId, viewer.userId)),
  );

/**
 * Tells Postgres who is asking, so its own rules apply the same permission a second time. Everything
 * that reads or changes a household's data runs inside this. Outside it, those tables look empty to
 * the app's database role. The setting ends with the transaction, so a pooled connection can't
 * carry it over to someone else. Never wait for Claude in here: it would hold the connection.
 */
export function withViewer<T>(db: Database, viewer: Viewer, run: (db: Database) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('planner.user_id', ${viewer.userId}, true), set_config('planner.household_id', ${viewer.householdId}, true)`,
    );
    return run(tx);
  });
}

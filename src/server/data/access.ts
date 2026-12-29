import "server-only";
import { and, eq, or } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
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

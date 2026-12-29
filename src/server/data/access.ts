import "server-only";
import { and, eq, or } from "drizzle-orm";
import { tasks } from "../db/schema";
import type { Viewer } from "./viewer";

/** The permission rule for tasks. Every query that reads or changes one goes through it. */
export const accessibleTo = (viewer: Viewer) =>
  and(
    eq(tasks.householdId, viewer.householdId),
    or(eq(tasks.visibility, "shared"), eq(tasks.ownerId, viewer.userId)),
  );

import "server-only";
import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { getEnv } from "../env";
import { createPool } from "./pool";
import * as schema from "./schema";
import type { Database } from "./types";

// Kept on globalThis so hot reloads in development don't open a new pool each time.
const store = globalThis as unknown as { plannerDb?: Database };

export function getDb(): Database {
  if (!store.plannerDb) {
    const pool = createPool(getEnv().DATABASE_URL);
    // Closes idle connections before Vercel suspends the function.
    attachDatabasePool(pool);
    store.plannerDb = drizzle(pool, { schema });
  }
  return store.plannerDb;
}

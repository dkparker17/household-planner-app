import "server-only";
import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getEnv } from "../env";
import * as schema from "./schema";
import type { Database } from "./types";

// Kept on globalThis so hot reloads in development don't open a new pool each time.
const store = globalThis as unknown as { plannerDb?: Database };

export function getDb(): Database {
  if (!store.plannerDb) {
    const pool = new Pool({ connectionString: getEnv().DATABASE_URL, max: 5 });
    // Closes idle connections before Vercel suspends the function.
    attachDatabasePool(pool);
    store.plannerDb = drizzle(pool, { schema });
  }
  return store.plannerDb;
}

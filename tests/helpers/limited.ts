import { sql } from "drizzle-orm";
import { withViewer } from "@/server/data/access";
import type { Viewer } from "@/server/data/viewer";
import type { Database } from "@/server/db/types";

// Tests set up and inspect data as the owner of the tables, who may see everything. The app's own code
// runs as `planner_app`, the role that has to obey the database's rules.

const testDbs = new WeakSet<object>();

/** From here on, every transaction on this database runs as the app's role, unless the rules are off for this run. */
export function limitTransactions(db: Database): Database {
  testDbs.add(db);
  if (process.env.ROW_SECURITY === "off") return db;
  const transaction = db.transaction.bind(db);
  db.transaction = (run, config) =>
    transaction(async (tx) => {
      await tx.execute(sql`set local role planner_app`);
      return run(tx);
    }, config);
  return db;
}

/**
 * Calls an access layer function the way src/server/data/index.ts does: inside `withViewer`. The test
 * config puts this around every exported function there, so a test can't forget it. A function without
 * a viewer, or called with a transaction that is open already, is left as it is.
 */
export function asTheApp<Args extends unknown[], Result>(run: (...args: Args) => Result) {
  return (...args: Args): Result => {
    const [db, viewer, ...rest] = args as unknown as [Database, Viewer | undefined, ...unknown[]];
    if (!testDbs.has(Object(db)) || !viewer?.householdId) return run(...args);
    return withViewer(db, viewer, async (tx) => run(...([tx, viewer, ...rest] as unknown as Args))) as Result;
  };
}

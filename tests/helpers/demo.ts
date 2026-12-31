import { sql } from "drizzle-orm";
import { createDemoAuth, type DemoAuth } from "@/server/auth/demo";
import { startDemo } from "@/server/data/demo";
import { resolveDemoViewer, type Viewer } from "@/server/data/viewer";
import type { Database } from "@/server/db/types";
import { BASE_URL } from "./google";

export const VISITOR = { today: "2027-03-10", timeZone: "America/New_York" };

export const testDemoAuth = (db: Database): DemoAuth =>
  createDemoAuth({ db, baseURL: BASE_URL, secret: "test-only-secret-that-is-long-enough-0123456789" });

/** A new demo household, as its first person. Each is for another visitor, unless told otherwise. */
export async function newDemo(db: Database, visitor: string = crypto.randomUUID()): Promise<Viewer> {
  const started = await startDemo(db, visitor, VISITOR);
  if (!started.ok) throw new Error(started.reason);
  return started.viewer;
}

/** The cookies of someone signed in to the demo. */
export async function signInAs(auth: DemoAuth, userId: string): Promise<Headers> {
  const { headers } = await auth.api.signInAs({ body: { userId }, headers: new Headers(), returnHeaders: true });
  return new Headers({ cookie: headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ") });
}

export async function viewerOf(db: Database, auth: DemoAuth, userId: string): Promise<Viewer> {
  const result = await resolveDemoViewer({ db, auth }, await signInAs(auth, userId));
  if (!result.ok) throw new Error(result.reason);
  return result.viewer;
}

/** As if a day had passed for this household. */
export const endDemo = (db: Database, viewer: Viewer) =>
  db.execute(sql`update demo_households set expires_at = now() - interval '1 second' where household_id = ${viewer.householdId}`);

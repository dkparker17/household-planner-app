import "server-only";
import { and, eq, gt, ne, sql } from "drizzle-orm";
import { isAllowed } from "../allowlist";
import type { Auth } from "../auth/config";
import type { DemoAuth } from "../auth/demo";
import { demoHouseholds, householdMembers, sessions, users } from "../db/schema";
import type { Database } from "../db/types";
import { ensureMembership, HouseholdFullError } from "./household";

declare const verified: unique symbol;

/**
 * Who is asking, as proven by their session. Every data function takes one.
 * The brand means other code can't build a Viewer from request data by accident:
 * this file is the only place that makes one.
 */
export type Viewer = {
  readonly userId: string;
  readonly householdId: string;
  readonly [verified]: true;
};

export type ViewerResult =
  | { ok: true; viewer: Viewer }
  | { ok: false; reason: "signed_out" | "not_allowed" | "household_full" | "demo_over" };

type Deps = { db: Database; auth: Auth; allowlist: ReadonlySet<string> };

export async function resolveViewer(deps: Deps, headers: Headers): Promise<ViewerResult> {
  const { db, auth, allowlist } = deps;
  const session = await auth.api.getSession({ headers });
  if (!session) return { ok: false, reason: "signed_out" };

  // Read the email fresh rather than trusting anything carried by the session.
  const userId = session.user.id;
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));

  // Allowlist check 3: on every request, so someone taken off the list loses
  // access straight away, and all their sessions end.
  if (!user || !isAllowed(allowlist, user.email)) {
    await db.delete(sessions).where(eq(sessions.userId, userId));
    return { ok: false, reason: "not_allowed" };
  }

  try {
    const householdId = await ensureMembership(db, userId);
    return { ok: true, viewer: { userId, householdId } as Viewer };
  } catch (error) {
    if (error instanceof HouseholdFullError) return { ok: false, reason: "household_full" };
    throw error;
  }
}

/** The household of someone in the public demo, or nothing once it has ended. Real people are never in one. */
export async function findDemoHousehold(db: Pick<Database, "select">, userId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ householdId: demoHouseholds.householdId })
    .from(householdMembers)
    .innerJoin(demoHouseholds, eq(demoHouseholds.householdId, householdMembers.householdId))
    .where(and(eq(householdMembers.userId, userId), gt(demoHouseholds.expiresAt, sql`now()`)));
  return row?.householdId;
}

/** The same as resolveViewer, for the public demo. It lets in nobody who is in a real household. */
export async function resolveDemoViewer({ db, auth }: { db: Database; auth: DemoAuth }, headers: Headers): Promise<ViewerResult> {
  const session = await auth.api.getSession({ headers });
  if (!session) return { ok: false, reason: "signed_out" };
  const userId = session.user.id;
  const householdId = await findDemoHousehold(db, userId);
  return householdId ? { ok: true, viewer: { userId, householdId } as Viewer } : { ok: false, reason: "demo_over" };
}

export type DemoRefusal = { ok: false; reason: "demo_visitor_limit" | "demo_all_taken" | "demo_busy" };

/**
 * A new made-up household. The database makes it, keeps to the limits, and fails if it also holds a
 * real one. `visitor` tells one visitor from another.
 */
export async function startDemoHousehold(db: Database, visitor: string): Promise<{ ok: true; alex: Viewer; sam: Viewer } | DemoRefusal> {
  const made = (await db.execute(sql`select refused, household, alex, sam from start_demo_household(${visitor})`)) as unknown as {
    rows: ({ refused: DemoRefusal["reason"] } | { refused: null; household: string; alex: string; sam: string })[];
  };
  const [row] = made.rows;
  if (row.refused !== null) return { ok: false, reason: row.refused };
  const { household: householdId, alex, sam } = row;
  return { ok: true, alex: { userId: alex, householdId } as Viewer, sam: { userId: sam, householdId } as Viewer };
}

/** The other of the two. Nothing in the request can name anyone else. */
export async function otherDemoPerson(db: Database, viewer: Viewer): Promise<string | undefined> {
  const [row] = await db
    .select({ id: householdMembers.userId })
    .from(householdMembers)
    .innerJoin(demoHouseholds, eq(demoHouseholds.householdId, householdMembers.householdId))
    .where(and(eq(householdMembers.householdId, viewer.householdId), ne(householdMembers.userId, viewer.userId)));
  return row?.id;
}

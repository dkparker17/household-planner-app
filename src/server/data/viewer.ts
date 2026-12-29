import "server-only";
import { eq } from "drizzle-orm";
import { isAllowed } from "../allowlist";
import type { Auth } from "../auth/config";
import { sessions, users } from "../db/schema";
import type { Database } from "../db/types";
import { ensureMembership, HouseholdFullError } from "./household";

declare const verified: unique symbol;

/**
 * Who is asking, as proven by their session. Every data function takes one.
 * The brand means other code can't build a Viewer from request data by accident:
 * resolveViewer is the only place that makes one.
 */
export type Viewer = {
  readonly userId: string;
  readonly householdId: string;
  readonly [verified]: true;
};

export type ViewerResult =
  | { ok: true; viewer: Viewer }
  | { ok: false; reason: "signed_out" | "not_allowed" | "household_full" };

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

import "server-only";
import { asc, count, eq, sql } from "drizzle-orm";
import { type ColorScheme, isColorScheme } from "../../lib/appearance";
import { MAX_MEMBERS } from "../allowlist";
import { householdMembers, households, profilePhotos, users } from "../db/schema";
import type { Database } from "../db/types";
import type { Viewer } from "./viewer";

export class HouseholdFullError extends Error {
  constructor() {
    super("This household already has two members.");
    this.name = "HouseholdFullError";
  }
}

// Any fixed number works, as long as nothing else in this database uses it.
const JOIN_LOCK = 4_815_001;

async function findHouseholdId(db: Pick<Database, "select">, userId: string) {
  const [row] = await db
    .select({ householdId: householdMembers.householdId })
    .from(householdMembers)
    .where(eq(householdMembers.userId, userId));
  return row?.householdId;
}

/**
 * Returns the user's household. The first person creates it, the second joins.
 * Safe to call on every request. Only call it for a user who passed the allowlist.
 */
export async function ensureMembership(db: Database, userId: string): Promise<string> {
  const existing = await findHouseholdId(db, userId);
  if (existing) return existing;

  return db.transaction(async (tx) => {
    // Transaction-level, so it is released at commit or rollback. A session-level
    // lock would break here: the pooler can give each transaction a different connection.
    await tx.execute(sql`select pg_advisory_xact_lock(${JOIN_LOCK})`);

    // Look again: another request may have finished while this one waited.
    const joined = await findHouseholdId(tx, userId);
    if (joined) return joined;

    const [found] = await tx
      .select({ id: households.id })
      .from(households)
      .orderBy(asc(households.createdAt))
      .limit(1);
    const household =
      found ??
      (await tx.insert(households).values({ name: "Our household" }).returning({ id: households.id }))[0];

    const [{ members }] = await tx
      .select({ members: count() })
      .from(householdMembers)
      .where(eq(householdMembers.householdId, household.id));
    if (members >= MAX_MEMBERS) throw new HouseholdFullError();

    await tx.insert(householdMembers).values({ householdId: household.id, userId });
    await tx
      .update(users)
      .set({ color: members === 0 ? "blue" : "gold" })
      .where(eq(users.id, userId));
    return household.id;
  });
}

export type Member = {
  id: string;
  name: string;
  color: "blue" | "gold";
  isViewer: boolean;
  /** The version of their photo, which is also its address. Empty if they have none. */
  photo?: string | null;
};

/** The people in the viewer's own household, with no emails or other account details. */
export async function listMembers(db: Database, viewer: Viewer): Promise<Member[]> {
  const rows = await db
    .select({ id: users.id, name: users.name, color: users.color, photo: profilePhotos.version })
    .from(householdMembers)
    .innerJoin(users, eq(users.id, householdMembers.userId))
    .leftJoin(profilePhotos, eq(profilePhotos.userId, users.id))
    .where(eq(householdMembers.householdId, viewer.householdId))
    .orderBy(asc(householdMembers.joinedAt));
  return rows.map((row) => ({ ...row, isViewer: row.id === viewer.userId }));
}

/** Your own choice. Nobody else's screens or data show it. */
export async function getColorScheme(db: Database, viewer: Viewer): Promise<ColorScheme> {
  const [user] = await db.select({ colorScheme: users.colorScheme }).from(users).where(eq(users.id, viewer.userId));
  return user?.colorScheme ?? "warm";
}

export async function setColorScheme(db: Database, viewer: Viewer, colorScheme: unknown) {
  if (!isColorScheme(colorScheme)) return { ok: false as const, reason: "invalid" as const };
  await db.update(users).set({ colorScheme }).where(eq(users.id, viewer.userId));
  return { ok: true as const };
}

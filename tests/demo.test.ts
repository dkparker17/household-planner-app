import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { withViewer } from "@/server/data/access";
import { listDashboards } from "@/server/data/dashboards";
import { startDemo } from "@/server/data/demo";
import { listEvents } from "@/server/data/events";
import { listMembers } from "@/server/data/household";
import { listNotes } from "@/server/data/notes";
import { listTasks } from "@/server/data/tasks";
import { otherDemoPerson, resolveDemoViewer, resolveViewer, startDemoHousehold, type Viewer } from "@/server/data/viewer";
import { parseAllowlist } from "@/server/allowlist";
import { demoHouseholds, households, sessions, users } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { readDemoMode } from "@/server/demo-mode";
import { createTestDb } from "./helpers/db";
import { endDemo, newDemo, signInAs, testDemoAuth, viewerOf, VISITOR } from "./helpers/demo";
import { BASE_URL, signIn, testAuth } from "./helpers/google";
import { addHousehold } from "./helpers/household";

const refusal = (work: Promise<unknown>) => work.then(() => "allowed", (error: Error) => String((error.cause as Error)?.message ?? error.message));

/** Runs as the app's own database role, whatever this test run does otherwise. */
const asTheAppsRole = <T>(db: Database, run: (tx: Database) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.execute(sql`set local role planner_app`);
    return run(tx);
  });

async function everythingSeenBy(db: Database, viewer: Viewer) {
  const events = await listEvents(db, viewer, { from: "2027-03-01", to: "2027-04-05" });
  if (!events.ok) throw new Error(events.reason);
  const items = [await listTasks(db, viewer), events.events, await listNotes(db, viewer), await listDashboards(db, viewer)].flat();
  return items.map(({ id, title, visibility, ownerId }) => ({ id, title, visibility, ownerId }));
}

describe("the demo setting", () => {
  it("is off unless it says on", () => {
    expect(readDemoMode({})).toBe(false);
    expect(readDemoMode({ DEMO_MODE: "" })).toBe(false);
    expect(readDemoMode({ DEMO_MODE: "on" })).toBe(true);
    for (const DEMO_MODE of ["true", "1", "ON", "off"]) expect(() => readDemoMode({ DEMO_MODE })).toThrow("must be");
  });

  it.each(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "ALLOWED_EMAILS", "ANTHROPIC_API_KEY"])("refuses to start beside %s, without showing it", (name) => {
    expect(() => readDemoMode({ DEMO_MODE: "on", [name]: "a-secret" })).toThrow(name);
    expect(() => readDemoMode({ DEMO_MODE: "on", [name]: "a-secret" })).not.toThrow("a-secret");
  });

  const shared = { DATABASE_URL: "postgres://localhost/planner", BETTER_AUTH_SECRET: "x".repeat(32), BETTER_AUTH_URL: BASE_URL };
  const household = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", ALLOWED_EMAILS: "alex@example.com" };
  async function started(settings: Record<string, string>) {
    vi.resetModules();
    for (const name of ["DEMO_MODE", "ANTHROPIC_API_KEY", "PRODUCTION_DATABASE_HOST", "VERCEL_ENV", ...Object.keys({ ...shared, ...household })]) vi.stubEnv(name, "");
    for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
    try {
      const { getEnv } = await import("@/server/env");
      const { getAuth, getDemoAuth } = await import("@/server/auth");
      const works = (run: () => unknown) => {
        try {
          return Boolean(run());
        } catch {
          return false;
        }
      };
      return { demo: getEnv().demo, google: works(getAuth), withoutAccount: works(getDemoAuth) };
    } finally {
      vi.unstubAllEnvs();
    }
  }

  it("gives each app only its own way to sign in", async () => {
    expect(await started({ ...shared, DEMO_MODE: "on" })).toEqual({ demo: true, google: false, withoutAccount: true });
    expect(await started({ ...shared, ...household })).toEqual({ demo: false, google: true, withoutAccount: false });
    await expect(started({ ...shared, DEMO_MODE: "on", ...household })).rejects.toThrow("can't have");
    await expect(started(shared)).rejects.toThrow("GOOGLE_CLIENT_ID");
  });
});

describe("starting a demo", () => {
  let db: Database;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("works as the app's own database role", async () => {
    const started = await asTheAppsRole(db, (tx) => startDemoHousehold(tx, "a"));
    if (!started.ok) throw new Error(started.reason);
    const { alex, sam } = started;
    expect(alex.householdId).toBe(sam.householdId);
    expect((await listMembers(db, alex)).map(({ name, color, isViewer }) => [name, color, isViewer])).toEqual([
      ["Alex", "blue", true],
      ["Sam", "gold", false],
    ]);
  });

  it("is refused by the database itself where a real household lives", async () => {
    await addHousehold(db, "Real");
    expect(await refusal(asTheAppsRole(db, (tx) => startDemoHousehold(tx, "a")))).toContain("holds a real household");
    expect(await db.$count(households)).toBe(1);
  });

  it("is refused where someone has signed in with Google, even without a household yet", async () => {
    await signIn(testAuth(db, parseAllowlist("alex@example.com")), { sub: "g", email: "alex@example.com", name: "Alex" });
    expect(await refusal(startDemoHousehold(db, "a"))).toContain("holds a real household");
  });

  it("is the only way to make a demo household, or to change when it ends", async () => {
    const viewer = await newDemo(db);
    const [real] = await db.insert(households).values({ name: "Real" }).returning();
    for (const change of [
      sql`insert into demo_households (household_id, expires_at, visitor) values (${real.id}, now(), 'a')`,
      sql`update demo_households set expires_at = now()`,
      sql`delete from demo_households`,
    ]) {
      expect(await refusal(asTheAppsRole(db, (tx) => tx.execute(change)))).toContain("permission denied");
    }
    expect((await db.select().from(demoHouseholds)).map((row) => row.householdId)).toEqual([viewer.householdId]);
  });

  it("refuses a visitor whose date or time zone makes no sense", async () => {
    for (const visitor of [null, {}, { ...VISITOR, today: "2027-02-30" }, { ...VISITOR, timeZone: "Nowhere/Here" }]) {
      expect(await startDemo(db, "a", visitor)).toEqual({ ok: false, reason: "invalid" });
    }
    expect(await db.$count(users)).toBe(0);
  });

  it("works on any date and in any time zone", async () => {
    for (const visitor of [
      { today: "2028-02-29", timeZone: "Pacific/Kiritimati" },
      { today: "2027-03-14", timeZone: "America/New_York" }, // The clocks change.
      { today: "2026-12-31", timeZone: "UTC" },
    ]) {
      expect(await startDemo(db, "a", visitor)).toMatchObject({ ok: true });
    }
  });
});

describe("the sample household", () => {
  let db: Database;
  let alex: Viewer;
  let sam: Viewer;
  let stranger: Viewer;
  beforeAll(async () => {
    db = await createTestDb();
    const auth = testDemoAuth(db);
    alex = await viewerOf(db, auth, (await newDemo(db)).userId);
    sam = await viewerOf(db, auth, (await otherDemoPerson(db, alex))!);
    stranger = await newDemo(db);
  });

  it("has something of every kind that is shared, and something private for each person", async () => {
    const [alexs, sams] = [await everythingSeenBy(db, alex), await everythingSeenBy(db, sam)];
    const shared = (items: typeof alexs) => items.filter((item) => item.visibility === "shared").map((item) => item.id).sort();
    expect(shared(alexs)).toEqual(shared(sams));
    expect(shared(alexs).length).toBeGreaterThan(15);
    for (const [viewer, items] of [[alex, alexs], [sam, sams]] as const) {
      const hidden = items.filter((item) => item.visibility === "private");
      expect(hidden.length).toBeGreaterThanOrEqual(5);
      expect(hidden.every((item) => item.ownerId === viewer.userId)).toBe(true);
    }
  });

  it("shows another visitor nothing, even without the app's own filter", async () => {
    const tables = (await db.execute(sql`select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relrowsecurity`)) as unknown as { rows: { name: string }[] };
    for (const { name } of tables.rows) {
      const seen = (await withViewer(db, stranger, async (tx) => {
        await tx.execute(sql`set local role planner_app`);
        return tx.execute(sql`select household_id from ${sql.identifier(name)}`);
      })) as unknown as { rows: { household_id: string }[] };
      expect(seen.rows.filter((row) => row.household_id !== stranger.householdId), name).toEqual([]);
    }
  });
});

describe("signing in to a demo", () => {
  let db: Database;
  let auth: ReturnType<typeof testDemoAuth>;
  let alex: Viewer;
  beforeEach(async () => {
    db = await createTestDb();
    auth = testDemoAuth(db);
    alex = await newDemo(db);
  });

  it("finds the other person of the same household, and no one else", async () => {
    await newDemo(db);
    const sam = (await otherDemoPerson(db, alex))!;
    expect(await viewerOf(db, auth, sam)).toEqual({ userId: sam, householdId: alex.householdId });
    expect(await otherDemoPerson(db, await viewerOf(db, auth, sam))).toBe(alex.userId);
  });

  it("ends with the household, for sessions that exist and for new ones", async () => {
    const headers = await signInAs(auth, alex.userId);
    await endDemo(db, alex);
    expect(await resolveDemoViewer({ db, auth }, headers)).toEqual({ ok: false, reason: "demo_over" });
    expect(await refusal(signInAs(auth, alex.userId))).toContain("Not allowed");
  });

  it("keeps no address of the visitor", async () => {
    await auth.api.signInAs({ body: { userId: alex.userId }, headers: new Headers({ "x-forwarded-for": "203.0.113.7" }) });
    expect((await db.select().from(sessions)).map((session) => session.ipAddress || null)).toEqual([null]);
  });

  it("never lets in a real person", async () => {
    const [real] = await addHousehold(db, "Real");
    expect(await refusal(signInAs(auth, real.userId))).toContain("Not allowed");
    expect(await db.$count(sessions, eq(sessions.userId, real.userId))).toBe(0);
  });

  it("isn't reachable from outside, and doesn't exist in the household app", async () => {
    const household = testAuth(db, parseAllowlist("alex@example.com"));
    expect("signInAs" in household.api).toBe(false);
    for (const path of ["sign-in-as", "made-up-people", "signInAs", "sign-in/anonymous"]) {
      for (const app of [auth, household]) {
        const request = new Request(`${BASE_URL}/api/auth/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE_URL },
          body: JSON.stringify({ userId: alex.userId }),
        });
        expect((await app.handler(request)).status, path).toBe(404);
      }
    }
  });

  it("means nothing to the household app, even with the same database and secret", async () => {
    const allowlist = parseAllowlist("alex@example.com");
    const result = await resolveViewer({ db, auth: testAuth(db, allowlist), allowlist }, await signInAs(auth, alex.userId));
    expect(result).toEqual({ ok: false, reason: "not_allowed" });
  });
});

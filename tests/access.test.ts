import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseAllowlist } from "@/server/allowlist";
import type { Auth } from "@/server/auth/config";
import { ensureMembership, HouseholdFullError, listMembers } from "@/server/data/household";
import { resolveViewer } from "@/server/data/viewer";
import { accounts, householdMembers, households, sessions, users } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { createTestDb } from "./helpers/db";
import { BASE_URL, signIn, testAuth } from "./helpers/google";

const alex = { sub: "g-alex", email: "alex@example.com", name: "Alex" };
const sam = { sub: "g-sam", email: "sam@example.com", name: "Sam" };
const third = { sub: "g-third", email: "third@example.com", name: "Third" };
const allowlist = parseAllowlist("alex@example.com, sam@example.com");

let db: Database;
let auth: Auth;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  db = await createTestDb();
  auth = testAuth(db, allowlist);
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  return () => warn.mockRestore();
});

async function viewerFor(person: typeof alex) {
  const { headers } = await signIn(auth, person);
  const result = await resolveViewer({ db, auth, allowlist }, headers);
  if (!result.ok) throw new Error(result.reason);
  return result.viewer;
}

describe("signing in", () => {
  it("lets an allowed person in, whatever case Google sends", async () => {
    const { location, headers } = await signIn(auth, { ...alex, email: "Alex@Example.COM" });
    expect(location).toBe("/");
    expect(await resolveViewer({ db, auth, allowlist }, headers)).toMatchObject({ ok: true });
  });

  it("refuses a third account through our allowlist and stores nothing", async () => {
    const { location, headers } = await signIn(auth, third);
    expect(new URL(location!, BASE_URL).searchParams.get("error")).toBe("not_allowed");
    expect(warn).toHaveBeenCalledWith("[auth] sign-in refused by allowlist");
    expect(await resolveViewer({ db, auth, allowlist }, headers)).toEqual({ ok: false, reason: "signed_out" });
    expect(await db.$count(users)).toBe(0);
    expect(await db.$count(sessions)).toBe(0);
  });

  it("refuses an allowed address that Google has not verified", async () => {
    const { location } = await signIn(auth, { ...alex, email_verified: false });
    expect(new URL(location!, BASE_URL).searchParams.get("error")).toBe("email_not_verified");
    expect(await db.$count(users)).toBe(0);
  });

  it("does not keep Google's tokens, at first sign-in or later ones", async () => {
    await signIn(auth, alex);
    await signIn(auth, alex);
    const rows = await db.select().from(accounts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ accessToken: null, refreshToken: null, idToken: null });
  });
});

describe("removing someone from the allowlist", () => {
  const onlyAlex = parseAllowlist("alex@example.com");

  it("ends their existing sessions on the next request", async () => {
    const { headers } = await signIn(auth, sam);
    const deps = { db, auth, allowlist: onlyAlex };
    expect(await resolveViewer(deps, headers)).toEqual({ ok: false, reason: "not_allowed" });
    expect(await db.$count(sessions)).toBe(0);
  });

  it("stops them signing in again", async () => {
    await signIn(auth, sam);
    const { location } = await signIn(testAuth(db, onlyAlex), sam);
    expect(new URL(location!, BASE_URL).searchParams.get("error")).toBe("not_allowed");
  });

  it("refuses a session even if the first check were bypassed", async () => {
    await signIn(auth, sam);
    await db.delete(sessions);
    const [user] = await db.select().from(users);
    const context = await testAuth(db, onlyAlex).$context;
    await expect(context.internalAdapter.createSession(user.id)).rejects.toThrow("Not allowed");
    expect(await db.$count(sessions)).toBe(0);
  });
});

describe("identity comes only from the session", () => {
  it("ignores user and household IDs sent with the request", async () => {
    const real = await viewerFor(alex);
    const other = await viewerFor(sam);
    const { headers } = await signIn(auth, alex);
    headers.set("x-user-id", other.userId);
    headers.append("cookie", `userId=${other.userId}; householdId=${crypto.randomUUID()}`);
    expect(await resolveViewer({ db, auth, allowlist }, headers)).toEqual({ ok: true, viewer: real });
  });

  it("refuses a tampered or expired session", async () => {
    const { headers } = await signIn(auth, alex);
    const forged = new Headers({ cookie: headers.get("cookie")!.replace(/session_token=./, "session_token=~") });
    expect(await resolveViewer({ db, auth, allowlist }, forged)).toMatchObject({ reason: "signed_out" });

    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(await resolveViewer({ db, auth, allowlist }, headers)).toMatchObject({ reason: "signed_out" });
  });
});

describe("household", () => {
  it("puts both people in one household, with different colours", async () => {
    const a = await viewerFor(alex);
    const s = await viewerFor(sam);
    expect(s.householdId).toBe(a.householdId);
    expect(await db.$count(households)).toBe(1);
    expect(await listMembers(db, a)).toEqual([
      { id: a.userId, name: "Alex", color: "blue", isViewer: true, photo: null },
      { id: s.userId, name: "Sam", color: "gold", isViewer: false, photo: null },
    ]);
  });

  it("refuses a third member even if the allowlist somehow let them through", async () => {
    await viewerFor(alex);
    await viewerFor(sam);
    const [extra] = await db.insert(users).values({ name: "Third", email: third.email }).returning();
    await expect(ensureMembership(db, extra.id)).rejects.toThrow(HouseholdFullError);
    expect(await db.$count(householdMembers)).toBe(2);
  });

  it("never lists members of another household", async () => {
    const viewer = await viewerFor(alex);
    const [outsider] = await db.insert(users).values({ name: "Outsider", email: "out@example.com" }).returning();
    const [elsewhere] = await db.insert(households).values({ name: "Elsewhere" }).returning();
    await db.insert(householdMembers).values({ householdId: elsewhere.id, userId: outsider.id });
    expect((await listMembers(db, viewer)).map((m) => m.name)).toEqual(["Alex"]);
  });

  it("lets the database itself reject a second household and unnormalized emails", async () => {
    const viewer = await viewerFor(alex);
    const [elsewhere] = await db.insert(households).values({ name: "Elsewhere" }).returning();
    await expect(
      db.insert(householdMembers).values({ householdId: elsewhere.id, userId: viewer.userId }),
    ).rejects.toThrow();
    await expect(
      db.update(users).set({ email: "Alex@Example.com" }).where(eq(users.id, viewer.userId)),
    ).rejects.toThrow();
  });
});

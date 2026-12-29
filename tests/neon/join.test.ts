import { existsSync } from "node:fs";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { parseAllowlist } from "@/server/allowlist";
import { ensureMembership, HouseholdFullError } from "@/server/data/household";
import { resolveViewer } from "@/server/data/viewer";
import { assertDatabaseMatchesEnvironment } from "@/server/db/guard";
import * as schema from "@/server/db/schema";
import { householdMembers, households, users } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { signIn, testAuth } from "../helpers/google";

/**
 * In-process Postgres has one connection, so it can't show a real race. This uses
 * separate connections through Neon's pooler, as separate Vercel instances would.
 * It works in its own temporary database on the dev branch and drops it afterwards,
 * so existing dev data is never touched.
 */
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const { DATABASE_URL, DATABASE_URL_UNPOOLED, PRODUCTION_DATABASE_HOST } = process.env;
if (!DATABASE_URL || !DATABASE_URL_UNPOOLED || !PRODUCTION_DATABASE_HOST) {
  throw new Error("Set DATABASE_URL, DATABASE_URL_UNPOOLED and PRODUCTION_DATABASE_HOST in .env.local.");
}
for (const url of [DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  assertDatabaseMatchesEnvironment(url, { PRODUCTION_DATABASE_HOST });
}
if (!new URL(DATABASE_URL).hostname.split(".")[0].endsWith("-pooler")) {
  throw new Error("DATABASE_URL must be Neon's pooled connection string for this test.");
}

const name = `join_test_${crypto.randomUUID().replaceAll("-", "")}`;
const inTestDatabase = (url: string) => Object.assign(new URL(url), { pathname: `/${name}` }).toString();

async function asAdmin(url: string, run: (client: Client) => Promise<unknown>) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

const pools: Pool[] = [];
let instances: Database[];

beforeAll(async () => {
  await asAdmin(DATABASE_URL_UNPOOLED, (c) => c.query(`create database "${name}"`));
  await asAdmin(inTestDatabase(DATABASE_URL_UNPOOLED), (c) =>
    migrate(drizzle(c), { migrationsFolder: "./drizzle" }),
  );
  instances = Array.from({ length: 6 }, () => {
    const pool = new Pool({ connectionString: inTestDatabase(DATABASE_URL), max: 3 });
    pools.push(pool);
    return drizzle(pool, { schema });
  });
  // Open every connection now, so connection setup doesn't stagger the race.
  await Promise.all(instances.map((db) => db.execute(sql`select 1`)));
});

afterAll(async () => {
  await Promise.all(pools.map((pool) => pool.end()));
  await asAdmin(DATABASE_URL_UNPOOLED, (c) => c.query(`drop database if exists "${name}" with (force)`));
});

beforeEach(async () => {
  await instances[0].execute(sql`truncate household_members, households, users cascade`);
});

const addUsers = (...names: string[]) =>
  instances[0]
    .insert(users)
    .values(names.map((n) => ({ name: n, email: `${n}@example.com` })))
    .returning({ id: users.id });

it.each(Array.from({ length: 10 }, (_, i) => i + 1))(
  "simultaneous first requests make one household (round %i)",
  async () => {
    const [a, b] = await addUsers("alex", "sam");
    const ids = await Promise.all(
      instances.map((db, i) => ensureMembership(db, i % 2 ? b.id : a.id)),
    );
    expect(new Set(ids).size).toBe(1);
    expect(await instances[0].$count(households)).toBe(1);
    const colors = await instances[0]
      .select({ color: users.color })
      .from(householdMembers)
      .innerJoin(users, sql`${users.id} = ${householdMembers.userId}`);
    expect(colors.map((c) => c.color).sort()).toEqual(["coral", "teal"]);
  },
);

it("lets exactly two of three simultaneous people join", async () => {
  const people = await addUsers("one", "two", "three");
  const results = await Promise.allSettled(people.map((p, i) => ensureMembership(instances[i], p.id)));
  const refused = results.filter((r) => r.status === "rejected");
  expect(refused).toHaveLength(1);
  expect(refused[0].reason).toBeInstanceOf(HouseholdFullError);
  expect(await instances[0].$count(householdMembers)).toBe(2);
});

it("handles two newly signed-in people opening the app at once", async () => {
  const allowlist = parseAllowlist("alex@example.com,sam@example.com");
  const people = ["alex", "sam"].map((n) => ({ sub: n, name: n, email: `${n}@example.com` }));
  const auths = [testAuth(instances[0], allowlist), testAuth(instances[1], allowlist)];
  // One at a time only up to Google's faked reply, which is shared; then together.
  const signedIn = [await signIn(auths[0], people[0]), await signIn(auths[1], people[1])];
  const results = await Promise.all(
    signedIn.map(({ headers }, i) =>
      resolveViewer({ db: instances[i], auth: auths[i], allowlist }, headers),
    ),
  );
  expect(results.every((r) => r.ok)).toBe(true);
  expect(await instances[0].$count(households)).toBe(1);
  expect(await instances[0].$count(householdMembers)).toBe(2);
});

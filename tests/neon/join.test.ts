import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { parseAllowlist } from "@/server/allowlist";
import { ensureMembership, HouseholdFullError } from "@/server/data/household";
import { resolveViewer } from "@/server/data/viewer";
import { householdMembers, households, users } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { signIn, testAuth } from "../helpers/google";
import { createNeonTestDb } from "../helpers/neon";

let instances: Database[];
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ instances, drop } = await createNeonTestDb(6));
});
afterAll(() => drop?.());

beforeEach(async () => {
  await instances[0].execute(sql`truncate tasks, household_members, households, users cascade`);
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

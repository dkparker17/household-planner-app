import type { Viewer } from "@/server/data/viewer";
import { householdMembers, households, users } from "@/server/db/schema";
import type { Database } from "@/server/db/types";

/** Adds a household with one viewer per name. Emails are random, so names can repeat. */
export async function addHousehold(db: Database, ...names: string[]): Promise<Viewer[]> {
  const [household] = await db.insert(households).values({ name: "Test" }).returning();
  const people = await db
    .insert(users)
    .values(names.map((name) => ({ name, email: `${crypto.randomUUID()}@example.com` })))
    .returning();
  await db
    .insert(householdMembers)
    .values(people.map((person) => ({ householdId: household.id, userId: person.id })));
  return people.map((person) => ({ userId: person.id, householdId: household.id }) as Viewer);
}

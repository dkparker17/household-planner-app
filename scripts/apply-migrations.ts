import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

/** Needs the owner's direct connection: Neon's pooler doesn't support migrations. */
export async function applyMigrations(url: string) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
    console.log("Migrations are up to date.");
  } finally {
    await client.end();
  }
}

import { existsSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { assertDatabaseMatchesEnvironment } from "../src/server/db/guard";

async function main() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  // Migrations need a direct connection; Neon's pooler doesn't support them.
  const url = process.env.DATABASE_URL_UNPOOLED;
  if (!url) throw new Error("DATABASE_URL_UNPOOLED is not set.");
  assertDatabaseMatchesEnvironment(url, process.env);

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
    console.log("Migrations are up to date.");
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

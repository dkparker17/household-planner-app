import { existsSync } from "node:fs";
import { assertDatabaseMatchesEnvironment } from "../src/server/db/guard";
import { applyMigrations } from "./apply-migrations";

async function main() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const url = process.env.DATABASE_URL_UNPOOLED;
  if (!url) throw new Error("DATABASE_URL_UNPOOLED is not set.");
  assertDatabaseMatchesEnvironment(url, process.env);
  await applyMigrations(url);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { Client } from "pg";
import { assertDatabaseMatchesEnvironment } from "../src/server/db/guard";

// Runs the public demo on this computer. It gets a database of its own on the dev branch, beside the
// planner's, and none of the household app's settings.

const DATABASE = "planner_demo";
const PORT = "3001";

const inDemoDatabase = (url: string) => Object.assign(new URL(url), { pathname: `/${DATABASE}` }).toString();

async function main() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const { DATABASE_URL, DATABASE_URL_UNPOOLED: owner, PRODUCTION_DATABASE_HOST } = process.env;
  if (!DATABASE_URL || !owner) throw new Error("Set up .env.local first. See README.md.");
  assertDatabaseMatchesEnvironment(owner, { PRODUCTION_DATABASE_HOST });

  const client = new Client({ connectionString: owner });
  await client.connect();
  try {
    const { rowCount } = await client.query("select 1 from pg_database where datname = $1", [DATABASE]);
    if (!rowCount) await client.query(`create database ${DATABASE}`);
  } finally {
    await client.end();
  }

  const env = {
    ...process.env,
    DEMO_MODE: "on",
    DATABASE_URL: inDemoDatabase(DATABASE_URL),
    DATABASE_URL_UNPOOLED: inDemoDatabase(owner),
    BETTER_AUTH_URL: `http://localhost:${PORT}`,
    // Empty, because Next.js would otherwise read them from .env.local, and the demo refuses to start with them.
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    ALLOWED_EMAILS: "",
    ANTHROPIC_API_KEY: "",
  };
  const run = (command: string, ...args: string[]) => spawnSync("npx", [command, ...args], { env, stdio: "inherit" }).status ?? 1;
  process.exitCode = run("tsx", "scripts/migrate.ts") || run("next", "dev", "--port", PORT);
}

main().catch((error: unknown) => {
  // Only the message: other details could include the connection string.
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Client } from "pg";
import { assertDatabaseMatchesEnvironment } from "../src/server/db/guard";
import { asRole, letSignIn, pooled, withSetting } from "./roles";

// Lets the app sign in to the dev database as `planner_app`, the role that has to obey the database's
// rules. Makes a new password, tries it, and saves it in .env.local. It never shows the password.

const FILE = ".env.local";

async function main() {
  if (!existsSync(FILE)) throw new Error(`${FILE} is missing. Run this in the project folder.`);
  process.loadEnvFile(FILE);
  const { DATABASE_URL_UNPOOLED: owner, PRODUCTION_DATABASE_HOST } = process.env;
  if (!owner || !PRODUCTION_DATABASE_HOST) {
    throw new Error(`Set DATABASE_URL_UNPOOLED and PRODUCTION_DATABASE_HOST in ${FILE}.`);
  }
  assertDatabaseMatchesEnvironment(owner, { PRODUCTION_DATABASE_HOST });

  const password = randomBytes(32).toString("hex");
  const client = new Client({ connectionString: owner });
  await client.connect();
  try {
    await letSignIn(client, "planner_app", password);
  } finally {
    await client.end();
  }

  const url = pooled(asRole(owner, "planner_app", password));
  await check(url);
  // Written beside it first, so a failure halfway can't leave half a file.
  const next = `${FILE}.local`;
  writeFileSync(next, withSetting(readFileSync(FILE, "utf8"), "DATABASE_URL", url), { mode: 0o600 });
  renameSync(next, FILE);
  console.log(`Done. DATABASE_URL in ${FILE} now signs in as planner_app. Restart the app if it is running.`);
}

async function check(url: string) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query("select rolname, rolbypassrls from pg_roles where rolname = current_user");
    if (rows[0]?.rolname !== "planner_app" || rows[0].rolbypassrls) throw new Error("Signed in as the wrong role.");
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  // Only the message: other details could include the connection string.
  console.error(`Nothing was changed in ${FILE}. ${error instanceof Error ? error.message : "Unknown error"}`);
  process.exit(1);
});

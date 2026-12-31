import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { assertDatabaseMatchesEnvironment } from "../src/server/db/guard";
import { ask, askSecretly } from "./ask";
import { canSignIn, makeLogin, ROLE } from "./login";
import { connectionStringIn, withSetting } from "./roles";

// Lets the app sign in as `planner_app`, the role that has to obey the database's rules. Makes a new
// password and tries it. For dev it saves the result in .env.local. For production it copies it, to be
// pasted into Vercel. It never shows a password.

const FILE = ".env.local";

async function main() {
  const target = process.argv[2] ?? "dev";
  if (target !== "dev" && target !== "production") throw new Error('Say "dev" or "production".');
  if (!existsSync(FILE)) throw new Error(`${FILE} is missing. Run this in the project folder.`);
  process.loadEnvFile(FILE);
  if (!process.env.PRODUCTION_DATABASE_HOST) throw new Error(`Set PRODUCTION_DATABASE_HOST in ${FILE}.`);
  await (target === "dev" ? switchDev() : switchProduction());
}

async function switchDev() {
  const { DATABASE_URL_UNPOOLED: owner, PRODUCTION_DATABASE_HOST } = process.env;
  if (!owner) throw new Error(`Set DATABASE_URL_UNPOOLED in ${FILE}.`);
  assertDatabaseMatchesEnvironment(owner, { PRODUCTION_DATABASE_HOST });

  const url = await makeLogin(owner);
  // Written beside it first, so a failure halfway can't leave half a file.
  const next = `${FILE}.local`;
  writeFileSync(next, withSetting(readFileSync(FILE, "utf8"), "DATABASE_URL", url), { mode: 0o600 });
  renameSync(next, FILE);
  console.log(`Done. DATABASE_URL in ${FILE} now signs in as ${ROLE}. Restart the app if it is running.`);
}

async function switchProduction() {
  const { PRODUCTION_DATABASE_HOST } = process.env;
  const owner = connectionStringIn(
    await askSecretly("Paste the owner's connection string of the production branch, then press Return. It stays hidden: "),
  );
  assertDatabaseMatchesEnvironment(owner, { PRODUCTION_DATABASE_HOST, VERCEL_ENV: "production" });

  if (await canSignIn(owner)) {
    console.log(`${ROLE} already has a password. A new one stops the live site until Vercel has it and has redeployed.`);
    if ((await ask('Type "replace" to go on: ')) !== "replace") throw new Error("Stopped.");
  }
  const url = await makeLogin(owner);
  execFileSync("pbcopy", { input: url });
  console.log("Done. The new connection string is copied. In Vercel, paste it into DATABASE_URL for Production and save.");
  await ask("Press Return here afterwards, to empty the clipboard. ");
  if (execFileSync("pbpaste", { encoding: "utf8" }) === url) execFileSync("pbcopy", { input: "" });
  console.log("The clipboard no longer holds it. The live site changes at its next deploy.");
}

main().catch((error: unknown) => {
  // Only the message: other details could include the connection string.
  console.error(`Not finished. ${error instanceof Error ? error.message : "Unknown error"}`);
  process.exit(1);
});

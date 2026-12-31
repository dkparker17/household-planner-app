import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { applyMigrations } from "./apply-migrations";
import { ask, askSecretly } from "./ask";
import { assertEmptyOrDemo, assertNotTheHouseholds, settingsFor } from "./demo-settings";
import { canSignIn, connected, makeLogin } from "./login";
import { connectionStringIn } from "./roles";

// Prepares the public demo's own database, and copies the settings for its Vercel project. It never
// shows a password, and refuses both databases of the household planner.

async function main() {
  if (!existsSync(".env.local")) throw new Error(".env.local is missing. Run this in the project folder.");
  process.loadEnvFile(".env.local");
  const { PRODUCTION_DATABASE_HOST, DATABASE_URL_UNPOOLED } = process.env;

  const owner = connectionStringIn(
    await askSecretly("Paste the connection string of the demo's own Neon project, then press Return. It stays hidden: "),
  );
  assertNotTheHouseholds(owner, [PRODUCTION_DATABASE_HOST, DATABASE_URL_UNPOOLED]);
  if (new URL(owner).hostname.split(".")[0].endsWith("-pooler")) throw new Error('Turn off "Connection pooling" in Neon and copy it again.');
  await connected(owner, assertEmptyOrDemo);
  await applyMigrations(owner);

  if (await canSignIn(owner)) {
    console.log("The demo was set up before. New settings stop it until Vercel has them and has redeployed.");
    if ((await ask('Type "replace" to go on: ')) !== "replace") throw new Error("Stopped.");
  }
  const settings = settingsFor({ app: await makeLogin(owner), owner, secret: randomBytes(32).toString("base64url") });
  execFileSync("pbcopy", { input: settings });
  console.log("Done. All five settings are copied. In the demo's Vercel project, paste them into the first Key field and save.");
  await ask("Press Return here afterwards, to empty the clipboard. ");
  if (execFileSync("pbpaste", { encoding: "utf8" }) === settings) execFileSync("pbcopy", { input: "" });
  console.log("The clipboard no longer holds them.");
}

main().catch((error: unknown) => {
  // Only the message: other details could include the connection string.
  console.error(`Not finished. ${error instanceof Error ? error.message : "Unknown error"}`);
  process.exit(1);
});

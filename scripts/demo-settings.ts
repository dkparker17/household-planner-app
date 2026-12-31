import type { ClientBase } from "pg";
import { isSameDatabase } from "../src/server/db/guard";

/** The demo needs a database of its own, so neither of the household's may be used. */
export function assertNotTheHouseholds(owner: string, household: (string | undefined)[]) {
  for (const other of household) {
    if (!other) throw new Error("Set PRODUCTION_DATABASE_HOST and DATABASE_URL_UNPOOLED in .env.local, so I can tell the databases apart.");
    if (isSameDatabase(owner, other)) throw new Error("That is a database of the household planner. The demo needs its own project.");
  }
}

/** Looks before anything is changed: a database with tables must already be a demo's. */
export async function assertEmptyOrDemo(client: ClientBase) {
  const { rows } = await client.query("select to_regclass('public.households') as planner, to_regclass('public.demo_households') as demo");
  if (rows[0].planner === null) return;
  const real =
    rows[0].demo === null ||
    (
      await client.query(`select exists (select 1 from accounts)
        or exists (select 1 from households h where not exists (select 1 from demo_households d where d.household_id = h.id)) as real`)
    ).rows[0].real;
  if (real) throw new Error("That database holds a real household. Nothing was changed.");
}

/** Everything the demo's Vercel project needs, as text its settings page takes in one paste. */
export const settingsFor = ({ app, owner, secret }: { app: string; owner: string; secret: string }) =>
  Object.entries({
    DEMO_MODE: "on",
    DATABASE_URL: app,
    DATABASE_URL_UNPOOLED: owner,
    BETTER_AUTH_SECRET: secret,
    PRODUCTION_DATABASE_HOST: new URL(owner).hostname,
  })
    .map(([name, value]) => `${name}="${value}"\n`)
    .join("");

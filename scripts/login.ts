import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { asRole, letSignIn, pooled } from "./roles";

export const ROLE = "planner_app";

export async function connected<T>(url: string, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export const canSignIn = (owner: string) =>
  connected(owner, async (client) => {
    const { rows } = await client.query("select rolcanlogin from pg_roles where rolname = $1", [ROLE]);
    if (!rows[0]) throw new Error(`This database has no ${ROLE} role yet. Apply the migrations first.`);
    return rows[0].rolcanlogin as boolean;
  });

/** Sets a new password and returns a connection string that uses it, once it is known to work. */
export async function makeLogin(owner: string): Promise<string> {
  const password = randomBytes(32).toString("hex");
  await connected(owner, (client) => letSignIn(client, ROLE, password));
  const url = pooled(asRole(owner, ROLE, password));
  await connected(url, async (client) => {
    const { rows } = await client.query("select current_user as name, row_security_active('tasks') as limited");
    if (rows[0].name !== ROLE || !rows[0].limited) throw new Error("The new login doesn't have to obey the rules.");
  });
  return url;
}

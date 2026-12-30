import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { expect, it } from "vitest";
import { asRole, letSignIn, pooled } from "../../scripts/roles";
import { devUrls } from "../helpers/neon";

async function using<T>(url: string, run: (client: Client) => Promise<T>) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

// Through a role of its own, so that the password in someone's .env.local keeps working.
it("signs in through the pooler as a role that must obey the rules", async () => {
  const { direct } = devUrls();
  const role = `planner_test_${randomBytes(8).toString("hex")}`;
  const password = randomBytes(32).toString("hex");
  await using(direct, async (owner) => {
    await owner.query(`create role ${role} nologin in role planner_app`);
    try {
      await letSignIn(owner, role, password);
      await using(pooled(asRole(direct, role, password)), async (app) => {
        const { rows } = await app.query(
          "select current_user as name, row_security_active('tasks') as limited, (select count(*)::int from tasks) as tasks",
        );
        expect(rows).toEqual([{ name: role, limited: true, tasks: 0 }]);
        await expect(app.query("delete from activity_log")).rejects.toThrow("permission denied");
        await expect(app.query("create table mine (id int)")).rejects.toThrow("permission denied");
      });
    } finally {
      await owner.query(`drop role ${role}`);
    }
  });
});

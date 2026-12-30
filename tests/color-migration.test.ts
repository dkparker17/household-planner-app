import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

const migration = (tag: string) => readFileSync(`drizzle/${tag}.sql`, "utf8").replaceAll("--> statement-breakpoint", "");

it("keeps people and tags apart when teal becomes the color for shared", async () => {
  const db = new PGlite();
  const { entries } = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string }[] };
  const change = entries.findIndex(({ tag }) => tag === "0016_shared_teal");
  for (const { tag } of entries.slice(0, change)) await db.exec(migration(tag));
  await db.exec(`
    insert into households (id, name) values ('00000000-0000-4000-8000-000000000001', 'Test');
    insert into users (name, email, color) values ('Alex', 'alex@example.com', 'teal'), ('Sam', 'sam@example.com', 'coral');
    insert into tags (household_id, name, color) values
      ('00000000-0000-4000-8000-000000000001', 'Home', 'teal'), ('00000000-0000-4000-8000-000000000001', 'Work', 'coral');
  `);

  await db.exec(migration("0016_shared_teal"));

  expect((await db.query("select name, color from users order by name")).rows).toEqual([
    { name: "Alex", color: "blue" },
    { name: "Sam", color: "gold" },
  ]);
  expect((await db.query("select name, color from tags order by name")).rows).toEqual([
    { name: "Home", color: "brown" },
    { name: "Work", color: "coral" },
  ]);
  await expect(db.exec("update tags set color = 'teal'")).rejects.toThrow("tags_color_known");
  await db.close();
});

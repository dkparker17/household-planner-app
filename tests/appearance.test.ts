import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getColorScheme, listMembers, setColorScheme } from "@/server/data/household";
import type { Viewer } from "@/server/data/viewer";
import { users } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";

let db: Database;
let alex: Viewer;
let sam: Viewer;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [alex, sam] = await addHousehold(db, "Alex", "Sam");
});

describe("the color scheme", () => {
  it("starts as warm", async () => {
    expect(await getColorScheme(db, alex)).toBe("warm");
  });

  it("changes for the person who chose it, and nobody else", async () => {
    expect(await setColorScheme(db, alex, "pink")).toEqual({ ok: true });
    expect(await getColorScheme(db, alex)).toBe("pink");
    expect(await getColorScheme(db, sam)).toBe("warm");
  });

  it("isn't part of what the other person can see", async () => {
    await setColorScheme(db, alex, "pink");
    expect(JSON.stringify(await listMembers(db, sam))).not.toContain("pink");
  });

  it.each(["rose", "", null, undefined, 1, ["pink"]])("refuses %j", async (wrong) => {
    expect(await setColorScheme(db, alex, wrong)).toEqual({ ok: false, reason: "invalid" });
    expect(await getColorScheme(db, alex)).toBe("warm");
  });

  it("is also checked by the database", async () => {
    const write = db.update(users).set({ colorScheme: "rose" as "pink" }).where(eq(users.id, alex.userId));
    await expect(write).rejects.toMatchObject({ cause: { constraint: "users_color_scheme_known" } });
  });
});

describe("the theme colors", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const start = css.indexOf(':root[data-scheme="pink"]');
  const [warm, pink] = [css.slice(0, start), css.slice(start, css.indexOf("\n}", start))];

  it("keeps shared, people and tags out of Pink, so they mean the same to both people", () => {
    expect(pink).toContain("--color-canvas");
    expect(pink).not.toMatch(/--color-(shared|on-shared|member|on-member|tag)/);
    expect(warm).toMatch(/--color-shared: #\w+;/);
  });

  it("doesn't load the photo in Pink", () => {
    expect(warm).toContain("url(");
    expect(pink).not.toContain("url(");
  });

  it("gives the browser's bars the same background as the page", () => {
    const layout = readFileSync("src/app/layout.tsx", "utf8") + readFileSync("src/app/mark.tsx", "utf8");
    for (const theme of [warm, pink]) {
      const [, light, dark] = /--color-canvas: light-dark\((#\w+), (#\w+)\)/.exec(theme)!;
      expect(layout).toContain(light);
      expect(layout).toContain(dark);
    }
  });
});

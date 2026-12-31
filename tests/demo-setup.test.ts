import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/types";
import { assertEmptyOrDemo, assertNotTheHouseholds, settingsFor } from "../scripts/demo-settings";
import { createTestDb } from "./helpers/db";
import { newDemo } from "./helpers/demo";
import { addHousehold } from "./helpers/household";

const url = (endpoint: string) => `postgresql://owner:pw@${endpoint}.us-east-1.aws.neon.tech/neondb`;
const [production, dev, own] = ["ep-calm-bird-aaa111", "ep-warm-lake-bbb222", "ep-new-hill-ccc333"].map(url);

describe("the database for the demo", () => {
  it("can't be one of the household's, by any of its names", () => {
    const check = (owner: string) => () => assertNotTheHouseholds(owner, [new URL(production).hostname, dev]);
    expect(check(own)).not.toThrow();
    for (const wrong of [production, dev, url("ep-calm-bird-aaa111-pooler")]) expect(check(wrong)).toThrow("household planner");
  });

  it("isn't chosen without knowing the household's", () => {
    expect(() => assertNotTheHouseholds(own, [undefined, dev])).toThrow("PRODUCTION_DATABASE_HOST");
  });

  describe("is looked at first", () => {
    let db: Database;
    beforeEach(async () => {
      db = await createTestDb();
    });
    const look = () => assertEmptyOrDemo({ query: (text: string) => db.execute(sql.raw(text)) } as unknown as Parameters<typeof assertEmptyOrDemo>[0]);

    it("and may be a demo's", async () => {
      await expect(look()).resolves.toBeUndefined();
      await newDemo(db);
      await expect(look()).resolves.toBeUndefined();
    });

    it("and may not hold a real household", async () => {
      await addHousehold(db, "Real");
      await expect(look()).rejects.toThrow("real household");
    });

    it("and may be empty, but not a planner from before the demo", async () => {
      await db.execute(sql`drop table demo_households cascade`);
      await expect(look()).rejects.toThrow("real household");
      await db.execute(sql`drop table households cascade`);
      await expect(look()).resolves.toBeUndefined();
    });
  });
});

describe("the demo's settings", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("are enough to start it, with its address from Vercel", async () => {
    const settings = settingsFor({ app: own.replace("owner", "planner_app"), owner: own, secret: "x".repeat(43) });
    for (const line of settings.trim().split("\n")) {
      const [, name, value] = /^(\w+)="(.*)"$/.exec(line)!;
      vi.stubEnv(name, value);
    }
    for (const name of ["BETTER_AUTH_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "ALLOWED_EMAILS", "ANTHROPIC_API_KEY"]) vi.stubEnv(name, "");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "demo.example.com");
    vi.resetModules();
    const { getEnv } = await import("@/server/env");
    expect(getEnv()).toMatchObject({ demo: true, claude: null, BETTER_AUTH_URL: "https://demo.example.com" });

    vi.stubEnv("VERCEL_ENV", "preview");
    vi.resetModules();
    expect((await import("@/server/env")).getEnv).toThrow("outside production");
  });
});

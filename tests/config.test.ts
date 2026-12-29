import { describe, expect, it } from "vitest";
import { isAllowed, parseAllowlist } from "@/server/allowlist";
import { assertDatabaseMatchesEnvironment } from "@/server/db/guard";

describe("allowlist", () => {
  const list = parseAllowlist("  Alex@Example.com , sam@example.com,");

  it("ignores case and surrounding whitespace on both sides", () => {
    expect(isAllowed(list, "alex@example.com")).toBe(true);
    expect(isAllowed(list, " SAM@EXAMPLE.COM\n")).toBe(true);
  });

  it("refuses anyone else, including lookalikes", () => {
    for (const email of ["third@example.com", "alex@example.com.evil.test", "xalex@example.com", ""]) {
      expect(isAllowed(list, email)).toBe(false);
    }
  });

  it("refuses to start when the list is empty, too long or malformed", () => {
    expect(() => parseAllowlist(undefined)).toThrow("at least one");
    expect(() => parseAllowlist(" , ")).toThrow("at least one");
    expect(() => parseAllowlist("a@x.com,b@x.com,c@x.com")).toThrow("at most 2");
    expect(() => parseAllowlist("a@x.com b@x.com")).toThrow("not an email");
  });
});

describe("database guard", () => {
  const PRODUCTION_DATABASE_HOST = "ep-old-bird-abc123.us-east-2.aws.neon.tech";
  const prodPooled = "postgresql://u:p@ep-old-bird-abc123-pooler.us-east-2.aws.neon.tech/planner";
  const prodDirect = "postgresql://u:p@ep-old-bird-abc123.us-east-2.aws.neon.tech/planner";
  const prodCompute = "postgresql://u:p@ep-old-bird-abc123-tvs.us-east-2.aws.neon.tech/planner";
  const prodComputePooled = "postgresql://u:p@ep-old-bird-abc123-tvs-pooler.us-east-2.aws.neon.tech/planner";
  const dev = "postgresql://u:p@ep-new-fish-def456-pooler.us-east-2.aws.neon.tech/planner";

  it.each([prodPooled, prodDirect, prodCompute, prodComputePooled])("keeps previews and laptops off production", (url) => {
    for (const VERCEL_ENV of ["preview", "development", undefined]) {
      expect(() =>
        assertDatabaseMatchesEnvironment(url, { VERCEL_ENV, PRODUCTION_DATABASE_HOST }),
      ).toThrow("Refusing");
    }
  });

  it("allows previews on dev, and production on production", () => {
    assertDatabaseMatchesEnvironment(dev, { VERCEL_ENV: "preview", PRODUCTION_DATABASE_HOST });
    assertDatabaseMatchesEnvironment(prodPooled, { VERCEL_ENV: "production", PRODUCTION_DATABASE_HOST });
  });

  it("refuses a Neon hostname it can't identify", () => {
    expect(() =>
      assertDatabaseMatchesEnvironment("postgresql://u:p@odd.neon.tech/planner", { PRODUCTION_DATABASE_HOST }),
    ).toThrow("Unrecognized");
  });

  it("refuses production on the dev database, and Vercel with no host set", () => {
    expect(() =>
      assertDatabaseMatchesEnvironment(dev, { VERCEL_ENV: "production", PRODUCTION_DATABASE_HOST }),
    ).toThrow("not pointed");
    expect(() => assertDatabaseMatchesEnvironment(dev, { VERCEL_ENV: "preview" })).toThrow("must be set");
  });
});

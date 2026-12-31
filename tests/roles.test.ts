import { expect, it } from "vitest";
import { asRole, connectionStringIn, pooled, withSetting } from "../scripts/roles";

const direct = "postgresql://owner:old@ep-calm-river-a1b2c3.us-east-1.aws.neon.tech/planner?sslmode=require";

it("signs in as another role through the pooler", () => {
  expect(pooled(asRole(direct, "planner_app", "new"))).toBe(
    "postgresql://planner_app:new@ep-calm-river-a1b2c3-pooler.us-east-1.aws.neon.tech/planner?sslmode=require",
  );
  expect(pooled(pooled(direct))).toBe(pooled(direct));
});

it("changes only the named setting", () => {
  const file = "# Mine\nDATABASE_URL='old'\nDATABASE_URL_UNPOOLED=keep\nOTHER=1\n";
  expect(withSetting(file, "DATABASE_URL", "a$&b")).toBe('# Mine\nDATABASE_URL="a$&b"\nDATABASE_URL_UNPOOLED=keep\nOTHER=1\n');
});

it("stops if the setting is missing or there twice", () => {
  expect(() => withSetting("OTHER=1\n", "DATABASE_URL", "x")).toThrow("exactly one");
  expect(() => withSetting("DATABASE_URL=1\nDATABASE_URL=2\n", "DATABASE_URL", "x")).toThrow("exactly one");
});

it("finds the connection string in what Neon copies, and never repeats a wrong paste", () => {
  expect(connectionStringIn(direct)).toBe(direct);
  expect(connectionStringIn(`psql '${direct}'`)).toBe(direct);
  expect(() => connectionStringIn("hunter2")).toThrow(/^That isn't a connection string. It starts with postgresql:\/\/$/);
});

import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Naming a field to leave it out of the rest is not an unused variable.
    rules: { "@typescript-eslint/no-unused-vars": ["warn", { ignoreRestSiblings: true }] },
  },
  {
    // Permission boundary: UI code reaches data only through src/server/data.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/server/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/server/db", "**/server/db/**", "drizzle-orm", "drizzle-orm/**", "pg"],
              message: "Use the access layer in @/server/data instead of the database.",
            },
          ],
        },
      ],
    },
  },
  {
    // One request is one transaction on one connection, which can't run queries side by side.
    files: ["src/server/data/**/*.ts", "src/server/chat/**/*.ts"],
    rules: {
      "no-restricted-properties": ["error", { object: "Promise", property: "all", message: "Use inOrder from db/in-order." }],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "next-env.d.ts"]),
]);

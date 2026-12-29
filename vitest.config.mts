import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": path("./src"),
      // Next.js handles this import itself; outside Next it always throws.
      "server-only": path("./tests/helpers/empty.ts"),
    },
  },
  test: {
    projects: [
      { extends: true, test: { name: "unit", include: ["tests/*.test.ts"] } },
      {
        // Needs the real Neon dev branch, so it only runs through `npm run test:neon`.
        extends: true,
        test: {
          name: "neon",
          include: ["tests/neon/*.test.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});

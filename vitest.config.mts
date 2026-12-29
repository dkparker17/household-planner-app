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
  test: { include: ["tests/**/*.test.ts"], exclude: ["tests/neon/**"] },
});

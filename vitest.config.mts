import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vitest/config";

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

const usesDatabase = readdirSync(path("./tests"))
  .filter((name) => name.endsWith(".test.ts") && readFileSync(path(`./tests/${name}`), "utf8").includes("createTestDb"))
  .map((name) => `tests/${name}`);

/**
 * Runs the access layer as the app's own database role in every test, not only in the ones about
 * it. See tests/helpers/limited.ts. index.ts does this itself, and access.ts is what does it.
 */
const accessLayerAsTheApp: Plugin = {
  name: "access-layer-as-the-app",
  enforce: "pre",
  transform(code, id) {
    if (!/\/src\/server\/data\/(?!index|access)[\w-]+\.ts$/.test(id)) return;
    // Written any other way, a function would be tested as the owner of the tables, who may see everything.
    const missed = /^export (?!async function )[^\n]*?(\w+)[^\w\n]*(?:<[^\n]*>)?\(\s*(?:db|tx): /m.exec(code);
    if (missed) throw new Error(`Write ${missed[1]} in ${id} as "export async function", so that it is tested as the app.`);
    const names: string[] = [];
    const inner = code.replace(/^export (async function (\w+))/gm, (_, start: string, name: string) => {
      names.push(name);
      return start;
    });
    const wrapped = names.map((name) => `const asTheApp_${name} = asTheApp(${name});\nexport { asTheApp_${name} as ${name} };`);
    return { code: `${inner}\nimport { asTheApp } from "@/../tests/helpers/limited";\n${wrapped.join("\n")}`, map: null };
  },
};

export default defineConfig({
  plugins: [accessLayerAsTheApp],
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
        // The same tests of the access layer with the database's rules off. With both on, a mistake in
        // the app's own filter would go unnoticed, because the database would cover for it.
        extends: true,
        test: { name: "app-rules-alone", include: usesDatabase, exclude: ["tests/row-security.test.ts"], env: { ROW_SECURITY: "off" } },
      },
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

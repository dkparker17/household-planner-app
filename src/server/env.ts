import "server-only";
import { z } from "zod";
import { parseAllowlist } from "./allowlist";
import { assertDatabaseMatchesEnvironment } from "./db/guard";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
});

function load() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // Names only: values are secrets.
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error(`Missing or invalid environment variables: ${names.join(", ")}`);
  }
  assertDatabaseMatchesEnvironment(parsed.data.DATABASE_URL, process.env);
  return { ...parsed.data, allowlist: parseAllowlist(process.env.ALLOWED_EMAILS) };
}

let cached: ReturnType<typeof load> | undefined;

/** Read on first use rather than at import, so builds don't need secrets. */
export function getEnv() {
  return (cached ??= load());
}

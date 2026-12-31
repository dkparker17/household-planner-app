import "server-only";
import { z } from "zod";
import { parseAllowlist } from "./allowlist";
import { assertDatabaseMatchesEnvironment } from "./db/guard";
import { readDemoMode } from "./demo-mode";

const forBoth = z.object({
  DATABASE_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
});
/** The demo has no Google sign-in that must know its address, so there it can come from Vercel. */
const forDemo = forBoth.extend({
  BETTER_AUTH_URL: z.preprocess((given) => given || `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL ?? ""}`, z.url()),
});
const forHousehold = forBoth.extend({
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
});

function read<Schema extends z.ZodType>(schema: Schema): z.output<Schema> {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // Names only: values are secrets.
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error(`Missing or invalid environment variables: ${names.join(", ")}`);
  }
  return parsed.data;
}

function load() {
  const demo = readDemoMode(process.env);
  const settings = read(demo ? forDemo : forBoth);
  assertDatabaseMatchesEnvironment(settings.DATABASE_URL, process.env);
  if (demo) return { ...settings, demo, claude: null };
  return {
    ...read(forHousehold),
    demo,
    allowlist: parseAllowlist(process.env.ALLOWED_EMAILS),
    // Optional: without a key the rest of the app works and chat says it is off.
    claude: process.env.ANTHROPIC_API_KEY
      ? { apiKey: process.env.ANTHROPIC_API_KEY, model: process.env.CHAT_MODEL || "claude-opus-5-6" }
      : null,
  };
}

let cached: ReturnType<typeof load> | undefined;

/** Read on first use rather than at import, so builds don't need secrets. */
export function getEnv() {
  return (cached ??= load());
}

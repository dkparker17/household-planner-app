type Settings = Record<string, string | undefined>;

/** What only the household app has. Each would let a stranger in, spend money, or hold real people. */
const HOUSEHOLD_ONLY = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "ALLOWED_EMAILS", "ANTHROPIC_API_KEY"];

/**
 * Whether this copy of the app is the public demo, where anyone may start a made-up household.
 * Anything unclear stops the app, so neither copy can turn into the other by accident.
 */
export function readDemoMode(env: Settings): boolean {
  if (!env.DEMO_MODE) return false;
  if (env.DEMO_MODE !== "on") throw new Error('DEMO_MODE must be "on" or left out.');
  const mixed = HOUSEHOLD_ONLY.filter((name) => env[name]);
  if (mixed.length > 0) throw new Error(`The demo can't have the household app's settings: ${mixed.join(", ")}`);
  return true;
}

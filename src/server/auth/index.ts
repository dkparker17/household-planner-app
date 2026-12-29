import "server-only";
import { getDb } from "../db/client";
import { getEnv } from "../env";
import { createAuth, type Auth } from "./config";

let cached: Auth | undefined;

export function getAuth(): Auth {
  if (!cached) {
    const env = getEnv();
    cached = createAuth({
      db: getDb(),
      allowlist: env.allowlist,
      baseURL: new URL(env.BETTER_AUTH_URL).origin,
      secret: env.BETTER_AUTH_SECRET,
      google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
    });
  }
  return cached;
}

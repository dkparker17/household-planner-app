import "server-only";
import { getDb } from "../db/client";
import { getEnv } from "../env";
import { createAuth, type Auth } from "./config";
import { createDemoAuth, type DemoAuth } from "./demo";

const shared = () => {
  const env = getEnv();
  return { db: getDb(), baseURL: new URL(env.BETTER_AUTH_URL).origin, secret: env.BETTER_AUTH_SECRET };
};

let cached: Auth | undefined;
let cachedDemo: DemoAuth | undefined;

/** Google sign-in for the household app. The demo doesn't have it. */
export function getAuth(): Auth {
  const env = getEnv();
  if (env.demo) throw new Error("The demo has no Google sign-in.");
  return (cached ??= createAuth({
    ...shared(),
    allowlist: env.allowlist,
    google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
  }));
}

/** Sign-in without an account. The household app doesn't have it. */
export function getDemoAuth(): DemoAuth {
  if (!getEnv().demo) throw new Error("This is not the demo.");
  return (cachedDemo ??= createDemoAuth(shared()));
}

/** Ends this device's session, in whichever of the two this is. */
export async function endSession(headers: Headers) {
  await (getEnv().demo ? getDemoAuth() : getAuth()).api.signOut({ headers });
}

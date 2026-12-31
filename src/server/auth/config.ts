import "server-only";
import { APIError } from "better-auth/api";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { eq } from "drizzle-orm";
import { isAllowed } from "../allowlist";
import * as schema from "../db/schema";
import type { Database } from "../db/types";

export const NOT_ALLOWED = "not_allowed";
export const EMAIL_NOT_VERIFIED = "email_not_verified";

const THIRTY_DAYS = 60 * 60 * 24 * 30;

export type SharedDeps = { db: Database; baseURL: string; secret: string };
type AuthDeps = SharedDeps & {
  allowlist: ReadonlySet<string>;
  google: { clientId: string; clientSecret: string };
};

/** How sessions work, the same in the household app and the demo. */
export const sharedOptions = ({ db, baseURL, secret }: SharedDeps) =>
  ({
    baseURL,
    secret,
    telemetry: { enabled: false },
    database: drizzleAdapter(db, { provider: "pg", schema, usePlural: true, transaction: true }),
    advanced: { database: { generateId: "uuid" } },
    session: {
      expiresIn: THIRTY_DAYS,
      // Fixed lifetime: Server Components can't write the refreshed cookie.
      disableSessionRefresh: true,
      // Every request reads the session from the database, so revoking is immediate.
      cookieCache: { enabled: false },
    },
  }) satisfies BetterAuthOptions;

// We only use Google to prove who someone is, never to call Google's APIs, so
// there is no reason to keep tokens that could be leaked.
const withoutTokens = { accessToken: null, refreshToken: null, idToken: null };

export function createAuth({ db, allowlist, baseURL, secret, google }: AuthDeps) {
  return betterAuth({
    ...sharedOptions({ db, baseURL, secret }),
    socialProviders: {
      google: { ...google, prompt: "select_account", includeGrantedScopes: false },
    },
    account: { accountLinking: { enabled: false } },
    onAPIError: { errorURL: `${baseURL}/sign-in` },
    user: {
      additionalFields: {
        color: { type: "string", required: false, input: false },
        colorScheme: { type: "string", required: false, input: false },
      },
      // Allowlist check 1: sees Google's current email on every sign-up and sign-in.
      validateUserInfo: ({ user }) => {
        if (user.emailVerified !== true) return { error: EMAIL_NOT_VERIFIED };
        if (!user.email || !isAllowed(allowlist, user.email)) {
          // No address in the log. This line is how we know that our list,
          // not Google's test-user restriction, refused the sign-in.
          console.warn("[auth] sign-in refused by allowlist");
          return { error: NOT_ALLOWED };
        }
      },
    },
    databaseHooks: {
      session: {
        create: {
          // Allowlist check 2: no session exists without passing, whatever the sign-in path.
          before: async (session) => {
            const [user] = await db
              .select({ email: schema.users.email })
              .from(schema.users)
              .where(eq(schema.users.id, session.userId));
            if (!user || !isAllowed(allowlist, user.email)) {
              throw new APIError("FORBIDDEN", { code: NOT_ALLOWED, message: "Not allowed" });
            }
          },
        },
      },
      account: {
        create: { before: async () => ({ data: withoutTokens }) },
        update: { before: async () => ({ data: withoutTokens }) },
      },
    },
    plugins: [nextCookies()], // Must stay last.
  });
}

export type Auth = ReturnType<typeof createAuth>;

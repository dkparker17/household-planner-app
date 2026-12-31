import "server-only";
import { betterAuth } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { nextCookies } from "better-auth/next-js";
import { z } from "zod";
import { findDemoHousehold } from "../data/viewer";
import { sharedOptions, type SharedDeps } from "./config";

const ONE_DAY = 60 * 60 * 24;

/** Signs in without proof of who someone is. Only the server can call it, and only for a made-up person. */
const signInAsMadeUp = {
  id: "made-up-people",
  endpoints: {
    signInAs: createAuthEndpoint.serverOnly({ method: "POST", body: z.object({ userId: z.uuid() }) }, async (ctx) => {
      const { internalAdapter } = ctx.context;
      const user = await internalAdapter.findUserById(ctx.body.userId);
      if (!user) throw new APIError("FORBIDDEN");
      await setSessionCookie(ctx, { session: await internalAdapter.createSession(user.id), user });
    }),
  },
};

/**
 * Sign-in for the public demo. It is separate from the household app's, instead of an extra way in
 * there, so that one has no code that signs anyone in without Google.
 */
export function createDemoAuth(deps: SharedDeps) {
  return betterAuth({
    ...sharedOptions(deps),
    session: { ...sharedOptions(deps).session, expiresIn: ONE_DAY },
    advanced: { ...sharedOptions(deps).advanced, ipAddress: { disableIpTracking: true } }, // Visitors are strangers.
    databaseHooks: {
      session: {
        create: {
          // No session exists for anyone real, or for a household that has ended.
          before: async (session) => {
            if (!(await findDemoHousehold(deps.db, session.userId))) throw new APIError("FORBIDDEN", { message: "Not allowed" });
          },
        },
      },
    },
    plugins: [signInAsMadeUp, nextCookies()], // nextCookies must stay last.
  });
}

export type DemoAuth = ReturnType<typeof createDemoAuth>;

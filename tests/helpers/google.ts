import { vi } from "vitest";
import { createAuth, type Auth } from "@/server/auth/config";
import type { Database } from "@/server/db/types";

export const BASE_URL = "http://localhost:3000";

export type GoogleProfile = {
  sub: string;
  email: string;
  name: string;
  email_verified?: boolean;
};

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function testAuth(db: Database, allowlist: ReadonlySet<string>): Auth {
  return createAuth({
    db,
    allowlist,
    baseURL: BASE_URL,
    secret: "test-only-secret-that-is-long-enough-0123456789",
    google: { clientId: "test-client", clientSecret: "test-client-secret" },
  });
}

const cookiesFrom = (response: Response) =>
  response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");

/**
 * Runs the app's real sign-in routes. Only Google's token endpoint is faked, and
 * it accepts anyone, so any refusal must come from our own code.
 */
export async function signIn(auth: Auth, profile: GoogleProfile) {
  const start = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify({ provider: "google", callbackURL: "/", errorCallbackURL: "/sign-in" }),
    }),
  );
  if (!start.ok) throw new Error(`Sign-in did not start: ${start.status}`);
  const { url } = (await start.json()) as { url: string };
  const authorize = new URL(url);

  const now = Math.floor(Date.now() / 1000);
  const idToken = [
    encode({ alg: "RS256", kid: "test" }),
    encode({
      iss: "https://accounts.google.com",
      aud: "test-client",
      iat: now,
      exp: now + 3600,
      nonce: authorize.searchParams.get("nonce") ?? undefined,
      email_verified: true,
      ...profile,
    }),
    "signature",
  ].join(".");
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const target = input instanceof Request ? input.url : String(input);
    if (target !== "https://oauth2.googleapis.com/token") throw new Error(`Unexpected fetch: ${target}`);
    return Response.json({
      access_token: "google-access-token",
      refresh_token: "google-refresh-token",
      id_token: idToken,
      token_type: "Bearer",
      expires_in: 3600,
    });
  });

  try {
    const state = authorize.searchParams.get("state")!;
    const finish = await auth.handler(
      new Request(`${BASE_URL}/api/auth/callback/google?code=test&state=${encodeURIComponent(state)}`, {
        headers: { cookie: cookiesFrom(start) },
      }),
    );
    return {
      location: finish.headers.get("location"),
      headers: new Headers({ cookie: cookiesFrom(finish) }),
    };
  } finally {
    fetchMock.mockRestore();
  }
}

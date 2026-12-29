import { z } from "zod";

/** A household holds two people, so the allowlist can't be longer than that. */
export const MAX_MEMBERS = 2;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Parses ALLOWED_EMAILS. Throws on anything unclear, so a typo can't widen access. */
export function parseAllowlist(raw: string | undefined): ReadonlySet<string> {
  const emails = (raw ?? "").split(",").map(normalizeEmail).filter(Boolean);
  const allowlist = new Set(emails);
  if (allowlist.size === 0) throw new Error("ALLOWED_EMAILS must list at least one email.");
  if (allowlist.size > MAX_MEMBERS) {
    throw new Error(`ALLOWED_EMAILS can list at most ${MAX_MEMBERS} emails.`);
  }
  for (const email of allowlist) {
    // The value is left out of the message so addresses don't end up in logs.
    if (!z.email().safeParse(email).success) {
      throw new Error("ALLOWED_EMAILS contains an entry that is not an email address.");
    }
  }
  return allowlist;
}

export function isAllowed(allowlist: ReadonlySet<string>, email: string): boolean {
  return allowlist.has(normalizeEmail(email));
}

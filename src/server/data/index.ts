import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getAuth } from "../auth";
import { getDb } from "../db/client";
import { getEnv } from "../env";
import * as household from "./household";
import { resolveViewer, type Viewer } from "./viewer";

// What the UI, and later Claude's tools, may use. Each function finds the viewer
// itself, so callers can neither forget the check nor choose who they are.

const getViewer = cache(async () => {
  const requestHeaders = await headers(); // First, so Next.js never prerenders these pages.
  return resolveViewer({ db: getDb(), auth: getAuth(), allowlist: getEnv().allowlist }, requestHeaders);
});

/** The signed-in member, or a redirect to sign-in. Call it in every page and action. */
export async function requireViewer(): Promise<Viewer> {
  const result = await getViewer();
  if (result.ok) return result.viewer;
  redirect(result.reason === "signed_out" ? "/sign-in" : `/sign-in?error=${result.reason}`);
}

export async function isSignedIn(): Promise<boolean> {
  return (await getViewer()).ok;
}

export const getMembers = cache(async () => {
  const viewer = await requireViewer();
  return household.listMembers(getDb(), viewer);
});

export type { Member } from "./household";

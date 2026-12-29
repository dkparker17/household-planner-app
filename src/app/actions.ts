"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";

export async function signInWithGoogle() {
  const { url } = await getAuth().api.signInSocial({
    headers: await headers(),
    body: { provider: "google", callbackURL: "/", errorCallbackURL: "/sign-in" },
  });
  if (!url) throw new Error("Google sign-in did not return a URL.");
  redirect(url);
}

export async function signOut() {
  await getAuth().api.signOut({ headers: await headers() });
  redirect("/sign-in");
}

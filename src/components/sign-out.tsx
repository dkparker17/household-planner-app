"use client";

import { signOut } from "@/app/actions";
import { forgetDrafts } from "@/lib/text-draft";

export function SignOut() {
  return (
    <form action={signOut} onSubmit={forgetDrafts}>
      <button className="min-h-target cursor-pointer text-sm whitespace-nowrap text-muted underline-offset-4 hover:text-ink hover:underline">
        Sign out
      </button>
    </form>
  );
}

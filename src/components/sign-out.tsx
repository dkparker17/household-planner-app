"use client";

import { signOut } from "@/app/actions";
import { forgetDrafts } from "@/lib/text-draft";
import { Icon } from "./icon";

export function SignOut() {
  return (
    <form action={signOut} onSubmit={forgetDrafts}>
      <button title="Sign out" className="grid min-h-target cursor-pointer place-items-center text-sm whitespace-nowrap text-muted underline-offset-4 hover:text-ink hover:underline lg:size-12">
        <Icon name="leave" className="hidden size-5 lg:block" />
        <span className="lg:sr-only">Sign out</span>
      </button>
    </form>
  );
}

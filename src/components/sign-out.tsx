"use client";

import { signOut } from "@/app/actions";
import { useDemo } from "@/lib/demo";
import { forgetDrafts } from "@/lib/text-draft";
import { Icon } from "./icon";

export function SignOut() {
  const label = useDemo() ? "Leave demo" : "Sign out";
  return (
    <form action={signOut} onSubmit={forgetDrafts}>
      <button title={label} className="grid min-h-target cursor-pointer place-items-center text-sm whitespace-nowrap text-muted underline-offset-4 hover:text-ink hover:underline lg:size-12">
        <Icon name="leave" className="hidden size-5 lg:block" />
        <span className="lg:sr-only">{label}</span>
      </button>
    </form>
  );
}

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signInWithGoogle } from "@/app/actions";
import { isSignedIn } from "@/server/data";

export const metadata: Metadata = { title: "Sign in" };

const MESSAGES = new Map([
  ["not_allowed", "That Google account isn’t on this household’s list. Try a different account."],
  ["email_not_verified", "Google hasn’t verified that email address. Verify it with Google, then try again."],
  ["household_full", "This household already has two members."],
]);

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  if (await isSignedIn()) redirect("/");
  const { error } = await searchParams;
  const message = error && (MESSAGES.get(String(error)) ?? "Sign-in didn’t finish. Please try again.");

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center px-gutter py-12">
      <div className="panel grid gap-6 p-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-balance">Household Planner</h1>
        <p className="mt-2 text-muted">To-dos, calendar and notes for the two of you.</p>
      </div>
      {message && (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-sm text-danger">
          {message}
        </p>
      )}
      <form action={signInWithGoogle}>
        <button className="min-h-target w-full cursor-pointer rounded-pill bg-action px-4 font-medium text-on-action hover:opacity-90">
          Continue with Google
        </button>
      </form>
      </div>
    </main>
  );
}

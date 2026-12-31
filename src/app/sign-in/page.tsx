import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signInWithGoogle } from "@/app/actions";
import { DemoStart } from "@/components/demo-start";
import { FULL_PAGE_ACTION, FullPage } from "@/components/full-page";
import { needsBotCheck } from "@/server/bot-check";
import { isDemo, isSignedIn } from "@/server/data";

export async function generateMetadata(): Promise<Metadata> {
  await isSignedIn(); // First, because it stops Next.js from drawing this page during the build, without settings.
  return { title: isDemo() ? "Demo" : "Sign in" };
}

const MESSAGES = new Map([
  ["not_allowed", "That Google account isn’t on this household’s list. Try a different account."],
  ["email_not_verified", "Google hasn’t verified that email address. Verify it with Google, then try again."],
  ["household_full", "This household already has two members."],
  ["demo_over", "That demo has ended. You can start a new one."],
]);

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  if (await isSignedIn()) redirect("/");
  const { error } = await searchParams;
  const message = error && (MESSAGES.get(String(error)) ?? "Sign-in didn’t finish. Please try again.");
  if (isDemo()) {
    return (
      <FullPage title="Household Planner" text="A calm planner for two people. This is a demo.">
        <DemoStart message={message || undefined} checkForBots={needsBotCheck()} />
      </FullPage>
    );
  }

  return (
    <FullPage title="Household Planner" text="To-dos, calendar and notes for the two of you.">
      {message && (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-sm text-danger">
          {message}
        </p>
      )}
      <form action={signInWithGoogle}>
        <button className={FULL_PAGE_ACTION}>Continue with Google</button>
      </form>
    </FullPage>
  );
}

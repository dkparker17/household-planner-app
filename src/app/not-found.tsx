import type { Metadata } from "next";
import Link from "next/link";
import { FULL_PAGE_ACTION, FullPage } from "@/components/full-page";

export const metadata: Metadata = { title: "Page not found" };

/** Any address that isn't part of the planner. Also shown to people who aren't signed in, so it says nothing else. */
export default function NotFound() {
  return (
    <FullPage title="There’s no page here" text="The address may be mistyped, or the page may have moved.">
      <Link href="/" className={FULL_PAGE_ACTION}>
        Go to Today
      </Link>
    </FullPage>
  );
}

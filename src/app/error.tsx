"use client";

import { FULL_PAGE_ACTION, FullPage } from "@/components/full-page";

/** When the whole page fails, for example because the database can't be reached. */
export default function AppError() {
  return (
    <FullPage title="Something went wrong" text="The planner couldn’t open. Anything already saved is safe. Try again in a moment.">
      <button type="button" onClick={() => window.location.reload()} className={FULL_PAGE_ACTION}>
        Try again
      </button>
    </FullPage>
  );
}

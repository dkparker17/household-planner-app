import type { Metadata } from "next";
import { Pages } from "@/components/pages";
import { Screen } from "@/components/screen";
import { getDashboards, getNotes } from "@/server/data";

export const metadata: Metadata = { title: "Pages" };

export default async function PagesPage() {
  // Both check who is asking, like every function in @/server/data.
  const [dashboards, notes] = await Promise.all([getDashboards(), getNotes()]);
  return (
    <Screen title="Pages">
      <Pages initialDashboards={dashboards} initialNotes={notes} />
    </Screen>
  );
}

import type { Metadata } from "next";
import { EmptyState, Screen } from "@/components/screen";
import { requireViewer } from "@/server/data";

export const metadata: Metadata = { title: "Calendar" };

export default async function CalendarPage() {
  await requireViewer(); // Layouts don't re-run on navigation, so each page checks too.
  return (
    <Screen title="Calendar">
      <EmptyState>The calendar isn’t ready yet.</EmptyState>
    </Screen>
  );
}

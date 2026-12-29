import type { Metadata } from "next";
import { EmptyState, Screen } from "@/components/screen";
import { requireViewer } from "@/server/data";

export const metadata: Metadata = { title: "Today" };

export default async function TodayPage() {
  await requireViewer(); // Layouts don't re-run on navigation, so each page checks too.
  return (
    <Screen title="Today">
      <EmptyState>Nothing here yet. Your to-dos will show up here once they’re built.</EmptyState>
    </Screen>
  );
}

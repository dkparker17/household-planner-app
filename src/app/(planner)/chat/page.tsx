import type { Metadata } from "next";
import { EmptyState, Screen } from "@/components/screen";
import { requireViewer } from "@/server/data";

export const metadata: Metadata = { title: "Chat" };

export default async function ChatPage() {
  await requireViewer(); // Layouts don't re-run on navigation, so each page checks too.
  return (
    <Screen title="Chat">
      <EmptyState>Chat with Claude isn’t ready yet.</EmptyState>
    </Screen>
  );
}

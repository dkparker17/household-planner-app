import type { Metadata } from "next";
import { EmptyState, Screen } from "@/components/screen";
import { requireViewer } from "@/server/data";

export const metadata: Metadata = { title: "Chat" };

/**
 * The chat panel lives in the layout, so a draft or an answer in progress survives
 * moving between tabs. This page only tells the layout to show it on a phone.
 */
export default async function ChatPage() {
  await requireViewer(); // Layouts don't re-run on navigation, so each page checks too.
  return (
    <div data-chat-tab>
      <Screen title="Chat">
        <EmptyState>Chat is open beside this, on every screen.</EmptyState>
      </Screen>
    </div>
  );
}

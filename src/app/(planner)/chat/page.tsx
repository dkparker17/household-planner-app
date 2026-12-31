import type { Metadata } from "next";
import { EmptyState, Screen } from "@/components/screen";
import { isDemo, requireViewer } from "@/server/data";

const title = () => (isDemo() ? "Activity" : "Chat");

export async function generateMetadata(): Promise<Metadata> {
  await requireViewer(); // First, because it stops Next.js from drawing this page during the build, without settings.
  return { title: title() };
}

/**
 * The chat panel lives in the layout, so a draft or an answer in progress survives
 * moving between tabs. This page only tells the layout to show it on a phone.
 */
export default async function ChatPage() {
  await requireViewer(); // Layouts don't re-run on navigation, so each page checks too.
  return (
    <div data-chat-tab>
      <Screen title={title()}>
        <EmptyState>{title()} is open beside this, on every screen.</EmptyState>
      </Screen>
    </div>
  );
}

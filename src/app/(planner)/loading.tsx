"use client";

import { usePathname } from "next/navigation";
import { tabLabel } from "@/components/nav";
import { Screen } from "@/components/screen";
import { SkeletonList } from "@/components/skeleton";

/** Shown at once when a tab is pressed, while the server checks who is asking. */
export default function Loading() {
  const pathname = usePathname();
  return (
    <div data-chat-tab={pathname === "/chat" || undefined}>
      <Screen title={tabLabel(pathname)}>
        <SkeletonList label="Loading…" />
      </Screen>
    </div>
  );
}

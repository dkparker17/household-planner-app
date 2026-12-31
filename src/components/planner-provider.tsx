"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, use, useEffect, useState } from "react";
import type { Assignee, Member, Tag } from "@/server/data";
import { DemoContext } from "@/lib/demo";
import { claimDrafts } from "@/lib/text-draft";
import { ToastProvider } from "./toasts";

const MembersContext = createContext<Member[]>([]);
const TagsContext = createContext<Tag[]>([]);

/** Tags as they were when the page loaded. Use `useTags` for the current ones. */
export const useInitialTags = () => use(TagsContext);

export function useMembers() {
  const members = use(MembersContext);
  return {
    members,
    viewer: members.find((m) => m.isViewer),
    find: (id: string | null) => members.find((m) => m.id === id),
    /** Everyone a task is for: nobody, one person or both. */
    assigned: (to: Assignee) => (to === "both" ? members : members.filter((m) => m.id === to)),
  };
}

type Props = { members: Member[]; tags: Tag[]; demo: boolean; children: React.ReactNode };

/** Lives inside the signed-in layout, so signing out throws away everything it holds. */
export function PlannerProvider({ members, tags, demo, children }: Props) {
  const [client] = useState(
    () =>
      new QueryClient({
        // By default requests wait silently while offline. Better to fail and say so.
        defaultOptions: { queries: { networkMode: "always" }, mutations: { networkMode: "always" } },
      }),
  );
  const viewerId = members.find((member) => member.isViewer)?.id;
  useEffect(() => {
    if (viewerId) claimDrafts(viewerId);
  }, [viewerId]);
  return (
    <QueryClientProvider client={client}>
      <MembersContext value={members}>
        <TagsContext value={tags}>
          <DemoContext value={demo}>
            <ToastProvider>{children}</ToastProvider>
          </DemoContext>
        </TagsContext>
      </MembersContext>
    </QueryClientProvider>
  );
}

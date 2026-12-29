"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, use, useState } from "react";
import type { Member } from "@/server/data";
import { ToastProvider } from "./toasts";

const MembersContext = createContext<Member[]>([]);

export function useMembers() {
  const members = use(MembersContext);
  return {
    members,
    viewer: members.find((m) => m.isViewer),
    find: (id: string | null) => members.find((m) => m.id === id),
  };
}

/** Lives inside the signed-in layout, so signing out throws away everything it holds. */
export function PlannerProvider({ members, children }: { members: Member[]; children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        // By default requests wait silently while offline. Better to fail and say so.
        defaultOptions: { queries: { networkMode: "always" }, mutations: { networkMode: "always" } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <MembersContext value={members}>
        <ToastProvider>{children}</ToastProvider>
      </MembersContext>
    </QueryClientProvider>
  );
}

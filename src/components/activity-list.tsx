"use client";

import { useToday } from "@/lib/browser-state";
import { describeActivity, formatWhen } from "@/lib/chat-words";
import { SignedOutError } from "@/lib/task-client";
import { useActivity } from "@/lib/use-chat";
import { Avatar } from "./avatar";
import { useMembers } from "./planner-provider";
import { EmptyState } from "./screen";
import { SkeletonList } from "./skeleton";

/** Recent changes to tasks this person may see, by either person or by Claude for them. */
export function ActivityList() {
  const { members } = useMembers();
  const { data, error, isPending } = useActivity();
  const today = useToday() ?? "";
  return (
    <div role="region" aria-label="Recent changes" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-gutter py-3">
      {error && (
        <p role="alert" className="mb-4 rounded-panel bg-danger-soft p-panel text-sm text-danger">
          {error instanceof SignedOutError
            ? "You’ve been signed out. Reload the page to sign in."
            : "Can’t reach the planner. This list may be out of date."}
        </p>
      )}
      {isPending && <SkeletonList label="Loading recent changes…" />}
      {data?.length === 0 && <EmptyState>No changes yet.</EmptyState>}
      <ul className={`grid gap-4 text-sm ${data ? "arrive" : ""}`}>
        {data?.map((entry) => {
          const { actor, who, did, detail } = describeActivity(entry, members, today);
          return (
            <li key={entry.id} className="flex items-start gap-3">
              {actor && <Avatar member={actor} />}
              <p className="min-w-0 wrap-anywhere">
                {who} {did} <span className="font-medium">{entry.title}</span>
                {detail && <span className="text-muted"> ({detail})</span>}
                <time dateTime={entry.createdAt} className="block text-muted">
                  {formatWhen(entry.createdAt, today)}
                </time>
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

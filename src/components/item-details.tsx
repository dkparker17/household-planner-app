"use client";

import type { Assignee, TaskSummary } from "@/server/data";
import { useTags } from "@/lib/use-tags";
import { Avatar, assigneeName } from "./avatar";
import { Icon, StateIcon } from "./icon";
import { useMembers } from "./planner-provider";
import { TagLabel } from "./tag-chip";

type Props = { visibility: TaskSummary["visibility"]; hasPage: boolean; tagIds: string[] };

/** The only place that is teal. Always the same, whatever the theme. */
export function VisibilityMark({ visibility }: { visibility: TaskSummary["visibility"] }) {
  const shared = visibility === "shared";
  return (
    <span className={`flex items-center gap-1.5 ${shared ? "text-ink" : ""}`}>
      <span
        className={`grid size-5 place-items-center rounded-pill transition-colors duration-(--motion-base) ${shared ? "bg-shared text-on-shared" : ""}`}
      >
        <StateIcon options={["shared", "private"]} value={visibility} />
      </span>
      {shared ? "Shared" : "Private"}
    </span>
  );
}

/** The details that tasks and events both show in a list. */
export function ItemDetails({ visibility, hasPage, tagIds }: Props) {
  const tags = useTags().filter((tag) => tagIds.includes(tag.id));
  return (
    <>
      <VisibilityMark visibility={visibility} />
      {hasPage && (
        <span className="flex items-center gap-1">
          <Icon name="notes" />
          Notes
        </span>
      )}
      {tags.map((tag) => (
        <TagLabel key={tag.id} tag={tag} />
      ))}
    </>
  );
}

/** Everyone it is for, at the end of its row. */
export function ItemPeople({ to }: { to: Assignee }) {
  const { members, assigned } = useMembers();
  const people = assigned(to);
  if (people.length === 0) return null;
  return (
    <span className="flex items-center gap-2 py-3.5 text-sm text-muted">
      <span className="flex gap-1">
        {people.map((person) => (
          <Avatar key={person.id} member={person} />
        ))}
      </span>
      <span className="sr-only">{assigneeName(to, members)}</span>
    </span>
  );
}

/** A brief highlight on something just added or changed, here or by someone else. */
export function Pulse({ onSeen }: { onSeen: () => void }) {
  return (
    <span aria-hidden="true" onAnimationEnd={onSeen} className="pulse-once absolute inset-0 -z-1 bg-soft" />
  );
}

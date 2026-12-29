"use client";

import type { Assignee, TaskSummary } from "@/server/data";
import { useTags } from "@/lib/use-tags";
import { Avatar, assigneeName } from "./avatar";
import { Icon, StateIcon } from "./icon";
import { useMembers } from "./planner-provider";
import { TagLabel } from "./tag-chip";

type Props = { visibility: TaskSummary["visibility"]; hasNotes: boolean; tagIds: string[] };

/** The details that tasks and events both show in a list. */
export function ItemDetails({ visibility, hasNotes, tagIds }: Props) {
  const tags = useTags().filter((tag) => tagIds.includes(tag.id));
  return (
    <>
      <span className="flex items-center gap-1">
        <StateIcon options={["shared", "private"]} value={visibility} />
        {visibility === "shared" ? "Shared" : "Private"}
      </span>
      {hasNotes && (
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
      <span className="sr-only sm:not-sr-only">{assigneeName(to, members)}</span>
    </span>
  );
}

/** A brief highlight on something just added or changed, here or by someone else. */
export function Pulse({ onSeen }: { onSeen: () => void }) {
  return (
    <span aria-hidden="true" onAnimationEnd={onSeen} className="pulse-once absolute inset-0 -z-1 bg-accent-soft" />
  );
}

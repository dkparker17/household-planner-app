"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import type { NoteSummary } from "@/server/data";
import { useToday } from "@/lib/browser-state";
import { formatDay, localDate } from "@/lib/dates";
import { knownTags } from "@/lib/draft";
import { draftIds, subscribeToDrafts } from "@/lib/text-draft";
import { hasAnyTag } from "@/lib/today";
import { useFresh } from "@/lib/use-fresh";
import { useNoteList } from "@/lib/use-notes";
import { useTags } from "@/lib/use-tags";
import { ItemDetails, Pulse } from "./item-details";
import { useMembers } from "./planner-provider";
import { EmptyState, LoadProblem } from "./screen";
import { SkeletonList } from "./skeleton";
import { TagFilter } from "./tag-filter";
import { TagManager } from "./tag-manager";

/** Every note this person may see, the last changed first. */
export function Notes({ initialNotes }: { initialNotes: NoteSummary[] }) {
  const { viewer } = useMembers();
  const { data: notes, error } = useNoteList(initialNotes);
  const today = useToday();
  const tags = useTags();
  const [chosen, setChosen] = useState<string[]>([]);
  const [managing, setManaging] = useState<{ from: Element } | null>(null);
  const [fresh, seen] = useFresh(notes);
  const unsaved = useSyncExternalStore(subscribeToDrafts, () => draftIds(viewer?.id ?? "", "note"), () => "").split(",");

  // The server doesn't know this device's date.
  if (!today) return <SkeletonList label="Loading your notes…" />;

  const filter = knownTags(chosen, tags); // A deleted tag must not keep hiding things.
  const visible = notes.filter((note) => hasAnyTag(note, filter));
  return (
    <div className="arrive">
      <TagFilter tags={tags} chosen={filter} onChange={setChosen}>
        <button
          type="button"
          onClick={(event) => setManaging({ from: event.currentTarget })}
          className="min-h-9 first:-ml-2 cursor-pointer px-2 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
        >
          {tags.length > 0 ? "Edit tags" : "Add tags"}
        </button>
      </TagFilter>
      {error && <LoadProblem error={error} />}
      {visible.length === 0 ? (
        <EmptyState>{filter.length > 0 ? "No notes with those tags." : "No notes yet. Add one to get started."}</EmptyState>
      ) : (
        <ul className="panel overflow-hidden">
          {visible.map((note) => (
            <NoteRow
              key={note.id}
              note={note}
              today={today}
              unsaved={unsaved.includes(note.id)}
              fresh={fresh.includes(note.id)}
              onSeen={() => seen(note.id)}
            />
          ))}
        </ul>
      )}
      {managing && <TagManager from={managing.from} onClose={() => setManaging(null)} />}
    </div>
  );
}

type RowProps = { note: NoteSummary; today: string; unsaved: boolean; fresh: boolean; onSeen: () => void };

function NoteRow({ note, today, unsaved, fresh, onSeen }: RowProps) {
  return (
    <li className="relative isolate border-line px-4 py-3.5 not-last:border-b hover:bg-accent-soft">
      {fresh && <Pulse key={note.version} onSeen={onSeen} />}
      <Link
        href={`/notes/${note.id}`}
        // Stretched over the whole row, so any part of it opens the note.
        className="font-medium wrap-anywhere after:absolute after:inset-0"
      >
        {note.title}
      </Link>
      {note.excerpt && <p className="mt-0.5 line-clamp-2 text-sm text-muted wrap-anywhere">{note.excerpt}</p>}
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
        {unsaved && <span className="font-semibold text-accent">Unsaved text on this device</span>}
        <span>Changed {formatDay(localDate(new Date(note.updatedAt)), today)}</span>
        <ItemDetails visibility={note.visibility} hasPage={false} tagIds={note.tagIds} />
      </p>
    </li>
  );
}

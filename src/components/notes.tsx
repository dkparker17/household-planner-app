"use client";

import Link from "next/link";
import type { NoteSummary } from "@/server/data";
import { useToday } from "@/lib/browser-state";
import { formatDay, localDate } from "@/lib/dates";
import { hasAnyTag } from "@/lib/today";
import { useFresh } from "@/lib/use-fresh";
import { useNoteList } from "@/lib/use-notes";
import { useUnsaved } from "@/lib/use-unsaved";
import { AddFirst } from "./add-first";
import { IconTile } from "./icon";
import { ItemDetails, Pulse } from "./item-details";
import { Row } from "./row";
import { EmptyState, LoadProblem } from "./screen";
import { SkeletonList } from "./skeleton";
import { TagBar, useChosenTags } from "./tag-bar";

/** Every note this person may see. */
export function Notes({ initialNotes }: { initialNotes: NoteSummary[] }) {
  const { data: notes, error } = useNoteList(initialNotes);
  const today = useToday();
  const [filter, setFilter] = useChosenTags();
  const [fresh, seen] = useFresh(notes);
  const unsaved = useUnsaved("note");

  // The server doesn't know this device's date.
  if (!today) return <SkeletonList label="Loading your notes…" />;

  const shown = notes.filter((note) => hasAnyTag(note, filter));
  return (
    <div className="arrive">
      <TagBar chosen={filter} onChange={setFilter} />
      {error && <LoadProblem error={error} />}
      {shown.length === 0 && filter.length > 0 ? (
        <EmptyState>No notes with those tags.</EmptyState>
      ) : shown.length === 0 ? (
        <AddFirst kind="note">No notes yet. Keep lists, plans and anything worth finding again here.</AddFirst>
      ) : (
        <ul className="panel overflow-hidden">
          {shown.map((note) => (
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
    </div>
  );
}

type RowProps = { note: NoteSummary; today: string; unsaved: boolean; fresh: boolean; onSeen: () => void };

function NoteRow({ note, today, unsaved, fresh, onSeen }: RowProps) {
  return (
    <Row item={note} className="relative isolate flex gap-3 border-line p-4 not-last:border-b hover:bg-soft">
      {fresh && <Pulse key={note.version} onSeen={onSeen} />}
      <IconTile icon="note" />
      <div className="min-w-0 flex-1">
        <Link
          href={`/notes/${note.id}`}
          // Stretched over the whole row, so any part of it opens the note.
          className="font-medium wrap-anywhere after:absolute after:inset-0"
        >
          {note.title}
        </Link>
        {note.excerpt && <p className="mt-0.5 line-clamp-2 text-sm text-muted wrap-anywhere">{note.excerpt}</p>}
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          {unsaved && <span className="font-semibold text-action">Unsaved text on this device</span>}
          <span>Changed {formatDay(localDate(new Date(note.updatedAt)), today)}</span>
          <ItemDetails visibility={note.visibility} hasPage={false} tagIds={note.tagIds} />
        </p>
      </div>
    </Row>
  );
}

"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import type { DashboardSummary, NoteSummary } from "@/server/data";
import { useToday } from "@/lib/browser-state";
import { topLevel } from "@/lib/dashboards";
import { formatDay, localDate } from "@/lib/dates";
import { knownTags } from "@/lib/draft";
import { draftIds, subscribeToDrafts } from "@/lib/text-draft";
import { hasAnyTag } from "@/lib/today";
import { useDashboardList } from "@/lib/use-dashboards";
import { useFresh } from "@/lib/use-fresh";
import { useNoteList } from "@/lib/use-notes";
import { useTags } from "@/lib/use-tags";
import { DashboardCard } from "./dashboard-card";
import { ItemDetails, Pulse } from "./item-details";
import { useMembers } from "./planner-provider";
import { EmptyState, LoadProblem } from "./screen";
import { SkeletonList } from "./skeleton";
import { TagFilter } from "./tag-filter";
import { TagManager } from "./tag-manager";

/** The IDs of pages with text on this device that isn't saved. */
function useUnsaved(type: "note" | "dashboard"): string[] {
  const { viewer } = useMembers();
  return useSyncExternalStore(subscribeToDrafts, () => draftIds(viewer?.id ?? "", type), () => "").split(",");
}

type Props = { initialDashboards: DashboardSummary[]; initialNotes: NoteSummary[] };

/** Every dashboard and note this person may see. */
export function Pages({ initialDashboards, initialNotes }: Props) {
  const { data: dashboards, error: dashboardError } = useDashboardList(initialDashboards);
  const { data: notes, error: noteError } = useNoteList(initialNotes);
  const error = dashboardError ?? noteError;
  const today = useToday();
  const tags = useTags();
  const [chosen, setChosen] = useState<string[]>([]);
  const [managing, setManaging] = useState<{ from: Element } | null>(null);
  const [freshNotes, noteSeen] = useFresh(notes);
  const [freshDashboards, dashboardSeen] = useFresh(dashboards ?? initialDashboards);
  const unsaved = useUnsaved("note");
  const unsavedDashboards = useUnsaved("dashboard");

  // The server doesn't know this device's date.
  if (!today) return <SkeletonList label="Loading your pages…" />;

  const filter = knownTags(chosen, tags); // A deleted tag must not keep hiding things.
  const all = dashboards ?? initialDashboards;
  // Inner ones are found in the one they are in. With a filter, each match shows wherever it is.
  const shown = filter.length > 0 ? all.filter((dashboard) => hasAnyTag(dashboard, filter)) : topLevel(all);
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
      <div className="grid gap-section">
        <section aria-label="Dashboards">
          <h2 className="mb-2 font-semibold">Dashboards</h2>
          {shown.length === 0 ? (
            <EmptyState>
              {filter.length > 0
                ? "No dashboards with those tags."
                : "No dashboards yet. Add one to keep a goal’s tasks, events and notes in one place."}
            </EmptyState>
          ) : (
            <ul className="panel overflow-hidden">
              {shown.map((dashboard) => (
                <DashboardCard
                  key={dashboard.id}
                  dashboard={dashboard}
                  inside={all.filter((other) => other.parentId === dashboard.id).length}
                  unsaved={unsavedDashboards.includes(dashboard.id)}
                  fresh={freshDashboards.includes(dashboard.id)}
                  onSeen={() => dashboardSeen(dashboard.id)}
                />
              ))}
            </ul>
          )}
        </section>
        <section aria-label="Notes">
          <h2 className="mb-2 font-semibold">Notes</h2>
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
                  fresh={freshNotes.includes(note.id)}
                  onSeen={() => noteSeen(note.id)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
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

"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { ItemRef, Note } from "@/server/data";
import { useToday } from "@/lib/browser-state";
import { explainNote, toNoteDraft, type NoteDraft } from "@/lib/note-client";
import { plainText } from "@/lib/page";
import { NO_CONNECTION } from "@/lib/task-client";
import { useDeleteNote, useNote, useUpdateNote } from "@/lib/use-notes";
import { useTagNames } from "@/lib/use-tags";
import { Icon, IconTile } from "./icon";
import { EditorForm, type Closer, type Kind } from "./item-editor";
import { OpenedItem, type OpenItem } from "./opened-item";
import { PageField } from "./page-field";
import { PageProblem } from "./screen";
import { SkeletonForm } from "./skeleton";
import { TagPicker } from "./tag-picker";
import { Field, OwnerVisibility } from "./task-fields";

const LABELS: Record<keyof NoteDraft, string> = {
  title: "Title",
  page: "Text",
  visibility: "Who can see it",
  tagIds: "Tags",
};

/** One note, with room to write. The same form as a task's or event's, without the window around it. */
export function NotePage({ id }: { id: string }) {
  const router = useRouter();
  const today = useToday();
  const { data: answer, isError, isFetching, refetch } = useNote(id);
  const update = useUpdateNote();
  const remove = useDeleteNote();
  const tagNames = useTagNames();
  const form = useRef<Closer>(null); // The form may want to ask about unsaved text first.
  const [opened, setOpened] = useState<OpenItem | null>(null);
  const toList = () => router.push("/notes");

  const kind: Kind<Note, NoteDraft> = {
    noun: "note",
    toDraft: toNoteDraft,
    labels: LABELS,
    texts: ["title", "page"],
    describe: {
      title: (v) => v.title,
      page: (v) => plainText(v.page) || "No text",
      visibility: (v) => (v.visibility === "shared" ? "Shared" : "Private"),
      tagIds: (v) => tagNames(v.tagIds),
    },
    save: async ({ id, version }, changes) => {
      const answer = await update.mutateAsync({ id, version, changes });
      return answer.ok ? { saved: answer.note } : answer;
    },
    saving: update.isPending,
    remove: async ({ id }) => {
      const answer = await remove.mutateAsync(id);
      return answer.ok ? undefined : answer;
    },
    removing: remove.isPending,
    holdToDelete: true,
    beforeLeaving: () => router.prefetch("/notes", { kind: "full" }),
    explain: (refusal) => explainNote(refusal as Parameters<typeof explainNote>[0]),
    fields: (draft, set, note) => (
      <>
        {/* In the same place as a dashboard's icon, but not a button: every note has this one. */}
        <Field label="Title">
          {(id) => (
            <div className="flex items-center gap-3">
              <IconTile icon="note" />
              <input
                id={id}
                required
                maxLength={200}
                autoComplete="off"
                className="field text-lg font-semibold"
                value={draft.title}
                onChange={(event) => set({ title: event.target.value })}
              />
            </div>
          )}
        </Field>
        <PageField label="Text" value={draft.page} onChange={(page) => set({ page })} item={note} />
        <TagPicker value={draft.tagIds} onChange={(tagIds) => set({ tagIds })} />
        <OwnerVisibility
          ownerId={note.ownerId}
          value={draft.visibility}
          mustShare={false}
          onChange={(visibility) => set({ visibility })}
        />
      </>
    ),
  };

  function open({ type, id }: ItemRef) {
    if (type === "note" || type === "dashboard") router.push(`/${type}s/${id}`);
    else setOpened({ type, id });
  }

  const unopened =
    answer && !answer.ok
      ? answer.reason === "signed_out"
        ? explainNote(answer)
        : "This note is unavailable." // A malformed address gets the same answer as a missing note.
      : isError
        ? NO_CONNECTION
        : "";

  return (
    // It takes back the room other screens leave for the + button, which isn't shown here.
    // The toolbar stays just under the top edge of whatever scrolls: the page on a phone, this column on a computer.
    <div className="max-lg:-mb-[calc(10rem-var(--spacing-tabs)-0.75rem)] [--page-height:45svh] [--toolbar-top:env(safe-area-inset-top)] lg:[--toolbar-top:-1.25rem]">
      <h1 className="sr-only">Note</h1>
      <button
        type="button"
        onClick={() => (form.current ? form.current.requestClose() : toList())}
        className="mb-2 -ml-2 flex min-h-target cursor-pointer items-center gap-1 pr-3 pl-1 text-muted hover:text-ink"
      >
        <Icon name="back" className="size-5" />
        All notes
      </button>
      {answer?.ok ? (
        <EditorForm ref={form} page item={answer.note} kind={kind} onClose={toList} today={today ?? ""} onOpen={open} />
      ) : unopened ? (
        <PageProblem onRetry={isError ? () => void refetch() : undefined} retrying={isFetching}>
          {unopened}
        </PageProblem>
      ) : (
        <div className="panel p-panel">
          <SkeletonForm label="Opening…" />
        </div>
      )}
      {opened && today && <OpenedItem item={opened} today={today} from={null} onClose={() => setOpened(null)} />}
    </div>
  );
}

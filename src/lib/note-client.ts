import type { NewNote, Note, NoteChanges, NoteRefusal, NoteSummary, Tag } from "@/server/data";
import { EXCERPT, plainText } from "./page";
import { type AnyTime, explain, send, type SignedOut } from "./task-client";

type One = { note: Note };

export const noteClient = {
  /** Tags come too, so one request every few seconds keeps both up to date. */
  list: () => send<{ notes: NoteSummary[]; tags: Tag[] }, SignedOut>("GET", "/notes"),
  get: (id: string) => send<One, NoteRefusal>("GET", `/notes/${id}`),
  create: (note: NewNote) => send<One, NoteRefusal>("POST", "/notes", note),
  update: (id: string, version: number, changes: NoteChanges) =>
    send<One, NoteRefusal>("PATCH", `/notes/${id}`, { version, changes }),
  remove: (id: string) => send<One, NoteRefusal>("DELETE", `/notes/${id}`, {}),
  restore: (id: string, version: number) => send<One, NoteRefusal>("POST", `/notes/${id}/undo`, { version }),
};

const OWN_WORDS: Partial<Record<NoteRefusal["reason"], string>> = {
  not_found: "This note is unavailable.",
  conflict: "This note has changed since you last saw it.",
  page_too_long: "This note is too long to save. The limit is 100,000 characters, or 2,000 lines.",
  unknown_block: "Part of this note has been removed since. Open it again.",
  owner_only: "Only the person who added this note can change who sees it.",
};
export const explainNote = (refusal: NoteRefusal | AnyTime) =>
  OWN_WORDS[refusal.reason as keyof typeof OWN_WORDS] ?? explain(refusal as Parameters<typeof explain>[0]);

/** The parts of a note a person can edit. */
export type NoteDraft = Pick<Note, "title" | "page" | "visibility" | "tagIds">;
export const toNoteDraft = ({ title, page, visibility, tagIds }: Note): NoteDraft => ({ title, page, visibility, tagIds });

export function toNoteSummary({ page, pageFormat: _format, original: _original, ...rest }: Note): NoteSummary {
  return { ...rest, excerpt: [...plainText(page)].slice(0, EXCERPT).join("") };
}

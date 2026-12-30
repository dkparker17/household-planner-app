"use client";

import { useIsMutating, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/toasts";
import type { NewNote, Note, NoteChanges, NoteSummary } from "@/server/data";
import { useInUse } from "./browser-state";
import { explainNote, noteClient, toNoteSummary } from "./note-client";
import { stay } from "./going";
import { deleteOptions, leaveLists, NOTES, OPEN_NOTE, PAGE_WAIT, saveOptions, SAVING } from "./refresh";
import { NO_CONNECTION, SignedOutError } from "./task-client";
import { TAGS } from "./use-tags";

const POLL_EVERY = 5000;

/** The list of notes, kept fresh while someone is looking at it. */
export function useNoteList(initialData: NoteSummary[]) {
  const client = useQueryClient();
  const inUse = useInUse(() => {
    void client.refetchQueries({ queryKey: NOTES }, { cancelRefetch: false });
  });
  const saving = useIsMutating({ mutationKey: SAVING }) > 0;
  return useQuery({
    queryKey: NOTES,
    queryFn: async () => {
      const answer = await noteClient.list();
      if (!answer.ok) throw new SignedOutError();
      client.setQueryData(TAGS, answer.tags); // Same request, so both stay in step.
      return answer.notes;
    },
    initialData,
    staleTime: POLL_EVERY,
    refetchInterval: inUse && !saving ? POLL_EVERY : false,
    refetchOnWindowFocus: "always",
    retry: (failures, error) => failures < 1 && !(error instanceof SignedOutError),
  });
}

/** One note with its text. Loaded again only after the chat changes something, and the page never lets that replace typing. */
export function useNote(id: string) {
  return useQuery({
    queryKey: [...OPEN_NOTE, id],
    queryFn: () => noteClient.get(id),
    staleTime: Infinity,
    gcTime: 0, // Always load the latest when a note is opened again.
    refetchOnReconnect: false,
    retry: 1,
  });
}

/** The last changed note comes first, as the server lists them. */
const putInList = (client: QueryClient, note: Note) =>
  client.setQueryData<NoteSummary[]>(NOTES, (list) => list && [toNoteSummary(note), ...list.filter((n) => n.id !== note.id)]);
const removeFromList = (client: QueryClient, id: string) =>
  client.setQueryData<NoteSummary[]>(NOTES, (list) => list?.filter((note) => note.id !== id));

export function useCreateNote() {
  const client = useQueryClient();
  return useMutation({
    ...saveOptions(client),
    mutationFn: (note: NewNote) => noteClient.create(note),
    onSuccess: (answer) => {
      if (answer.ok) putInList(client, answer.note);
      else if (answer.reason === "unknown_tag") void client.invalidateQueries({ queryKey: TAGS });
    },
  });
}

export function useUpdateNote() {
  const client = useQueryClient();
  return useMutation({
    ...saveOptions(client),
    mutationFn: (save: { id: string; version: number; changes: NoteChanges }) =>
      noteClient.update(save.id, save.version, save.changes),
    onSuccess: (answer, { id }) => {
      if (answer.ok) putInList(client, answer.note);
      else if (answer.reason === "not_found") removeFromList(client, id);
      else if (answer.reason === "unknown_tag") void client.invalidateQueries({ queryKey: TAGS });
    },
  });
}

export function useDeleteNote() {
  const client = useQueryClient();
  const toast = useToast();
  const { mutate: restore } = useMutation({
    ...saveOptions(client),
    mutationFn: (note: Note) => noteClient.restore(note.id, note.version),
    onMutate: (note: Note) => stay(note),
    onSuccess: (answer, note) => {
      if (answer.ok) putInList(client, answer.note);
      else if (answer.reason === "conflict") toast(`Can’t undo: “${note.title}” has changed since.`);
      else toast(explainNote(answer));
    },
    onError: (_error, note) => toast(NO_CONNECTION, () => restore(note)),
  });
  return useMutation({
    ...deleteOptions(client),
    mutationFn: (id: string) => noteClient.remove(id),
    onSuccess: (answer, id) => {
      if (answer.ok) {
        toast(`Deleted “${answer.note.title}”`, () => restore(answer.note));
        leaveLists(client, { id }, () => removeFromList(client, id), PAGE_WAIT);
      } else if (answer.reason === "not_found") removeFromList(client, id);
    },
  });
}

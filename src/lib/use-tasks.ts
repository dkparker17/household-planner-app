"use client";

import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  type DefinedUseQueryResult,
  type QueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useToast } from "@/components/toasts";
import type { Contents, NewTask, Task, TaskChanges, TaskSummary, UndoAction } from "@/server/data";
import { useInUse } from "./browser-state";
import { formatDay, localDate } from "./dates";
import type { CalendarItems } from "./event-client";
import { stay } from "./going";
import { CALENDAR, CONTENTS, deleteOptions, leaveLists, saveOptions, SAVING, TASKS } from "./refresh";
import { explain, NO_CONNECTION, SignedOutError, taskClient } from "./task-client";
import { TAGS } from "./use-tags";

const POLL_EVERY = 5000;

async function fetchList(client: QueryClient): Promise<TaskSummary[]> {
  const answer = await taskClient.list();
  if (!answer.ok) throw new SignedOutError();
  client.setQueryData(TAGS, answer.tags); // Same request, so both stay in step.
  return answer.tasks;
}

/** The task list, kept fresh while someone is looking at it. Undefined until it loads, unless it comes with the page. */
export function useTaskList(initialData: TaskSummary[]): DefinedUseQueryResult<TaskSummary[]>;
export function useTaskList(): UseQueryResult<TaskSummary[]>;
export function useTaskList(initialData?: TaskSummary[]): UseQueryResult<TaskSummary[]> {
  const client = useQueryClient();
  const inUse = useInUse(() => {
    void client.refetchQueries({ queryKey: TASKS }, { cancelRefetch: false });
  });
  // A poll that overlaps a save could briefly bring back the old state.
  const saving = useIsMutating({ mutationKey: SAVING }) > 0;

  return useQuery({
    queryKey: TASKS,
    queryFn: () => fetchList(client),
    initialData,
    staleTime: POLL_EVERY,
    refetchInterval: inUse && !saving ? POLL_EVERY : false, // Also stops while the tab is hidden.
    refetchOnWindowFocus: "always",
    retry: (failures, error) => failures < 1 && !(error instanceof SignedOutError),
  });
}

/** One task with its notes. Never refreshed while open, so it can't disturb typing. */
export function useTask(id: string) {
  return useQuery({
    queryKey: ["task", id],
    queryFn: () => taskClient.get(id),
    staleTime: Infinity,
    gcTime: 0, // Always load the latest when a task is opened again.
    refetchOnReconnect: false,
    retry: 1,
  });
}

function toSummary({ page, pageFormat: _format, original: _original, ...rest }: Task): TaskSummary {
  return { ...rest, hasPage: page.length > 0 };
}

/** The calendar has its own copy of finished tasks, and an open dashboard one of everything in it. */
function changeCopies(client: QueryClient, change: (tasks: TaskSummary[]) => TaskSummary[]) {
  client.setQueriesData<Contents>({ queryKey: CONTENTS }, (items) => items && { ...items, tasks: change(items.tasks) });
  client.setQueriesData<CalendarItems>({ queryKey: CALENDAR }, (items) =>
    items && { ...items, finished: change(items.finished) },
  );
}

function putInList(client: QueryClient, summary: TaskSummary) {
  const swap = (list: TaskSummary[]) => list.map((t) => (t.id === summary.id ? summary : t));
  client.setQueryData<TaskSummary[]>(TASKS, (list) =>
    list?.some((t) => t.id === summary.id) ? swap(list) : list && [...list, summary],
  );
  changeCopies(client, swap);
}

function removeFromList(client: QueryClient, id: string) {
  const without = (list: TaskSummary[]) => list.filter((t) => t.id !== id);
  client.setQueryData<TaskSummary[]>(TASKS, (list) => list && without(list));
  changeCopies(client, without);
}

export function useCreateTask() {
  const client = useQueryClient();
  return useMutation({
    ...saveOptions(client),
    mutationFn: (task: NewTask) => taskClient.create(task),
    onSuccess: (answer) => {
      if (answer.ok) putInList(client, toSummary(answer.task));
      else if (answer.reason === "unknown_tag") void client.invalidateQueries({ queryKey: TAGS });
    },
  });
}

export function useUpdateTask() {
  const client = useQueryClient();
  return useMutation({
    ...saveOptions(client),
    mutationFn: (save: { id: string; version: number; changes: TaskChanges }) =>
      taskClient.update(save.id, save.version, save.changes),
    onSuccess: (answer, { id }) => {
      if (answer.ok) putInList(client, toSummary(answer.task));
      else if (answer.reason === "not_found") removeFromList(client, id);
      else if (answer.reason === "unknown_tag") void client.invalidateQueries({ queryKey: TAGS });
    },
  });
}

type Undo = { task: Pick<Task, "id" | "title" | "version">; action: UndoAction };

function useUndo() {
  const client = useQueryClient();
  const toast = useToast();
  const { mutate } = useMutation({
    ...saveOptions(client),
    mutationFn: ({ task, action }: Undo) => taskClient.undo(task.id, action, task.version),
    onMutate: ({ task }) => stay(task),
    onSuccess: (answer, { task }) => {
      if (answer.ok) putInList(client, toSummary(answer.task));
      else if (answer.reason === "conflict") toast(`Can’t undo: “${task.title}” has changed since.`);
      else toast(explain(answer));
    },
    onError: (_error, undo) => toast(NO_CONNECTION, () => mutate(undo)),
  });
  return mutate;
}

export function useCompleteTask(id: string) {
  const client = useQueryClient();
  const toast = useToast();
  const undo = useUndo();
  return useMutation({
    ...saveOptions(client),
    scope: { id: `complete-${id}` }, // Quick double taps are sent in order.
    mutationFn: (completed: boolean) => taskClient.setCompleted(id, completed),
    onMutate: async (completed) => {
      await client.cancelQueries({ queryKey: TASKS });
      await client.cancelQueries({ queryKey: CONTENTS });
      const finished = client.getQueriesData<CalendarItems>({ queryKey: CALENDAR });
      const held = client.getQueriesData<Contents>({ queryKey: CONTENTS });
      const known = [
        ...(client.getQueryData<TaskSummary[]>(TASKS) ?? []),
        ...finished.flatMap(([, items]) => items?.finished ?? []),
        ...held.flatMap(([, items]) => items?.tasks ?? []),
      ];
      const before = known.find((t) => t.id === id);
      if (before) putInList(client, { ...before, completedAt: completed ? new Date().toISOString() : null });
      return before;
    },
    onSuccess: (answer, completed, before) => {
      if (answer.ok) {
        const { task } = answer;
        putInList(client, toSummary(task));
        if (completed && answer.changed) {
          const next = answer.next ? `. Next: ${formatDay(answer.next, localDate(new Date()))}` : "";
          toast(`Completed “${task.title}”${next}`, () => undo({ task, action: "complete" }));
        }
        return;
      }
      if (answer.reason === "not_found") removeFromList(client, id);
      else if (before) putInList(client, before);
      toast(explain(answer));
    },
    onError: (_error, _completed, before) => {
      if (before) putInList(client, before);
      toast(NO_CONNECTION);
    },
  });
}

export function useDeleteTask() {
  const client = useQueryClient();
  const toast = useToast();
  const undo = useUndo();
  return useMutation({
    ...deleteOptions(client),
    mutationFn: (id: string) => taskClient.remove(id),
    onSuccess: (answer, id) => {
      if (answer.ok) {
        const { task } = answer;
        toast(`Deleted “${task.title}”`, () => undo({ task, action: "delete" }));
        leaveLists(client, { id }, () => removeFromList(client, id));
      } else if (answer.reason === "not_found") removeFromList(client, id);
    },
  });
}

"use client";

import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useToast } from "@/components/toasts";
import type { NewTask, Task, TaskChanges, TaskSummary, UndoAction } from "@/server/data";
import { useInUse } from "./browser-state";
import { explain, NO_CONNECTION, SignedOutError, taskClient } from "./task-client";
import { TAGS } from "./use-tags";

const LIST = ["tasks"];
const POLL_EVERY = 5000;

async function fetchList(client: QueryClient): Promise<TaskSummary[]> {
  const answer = await taskClient.list();
  if (!answer.ok) throw new SignedOutError();
  client.setQueryData(TAGS, answer.tags); // Same request, so both stay in step.
  return answer.tasks;
}

/** The task list, kept fresh while someone is looking at it. */
export function useTaskList(initialData: TaskSummary[]) {
  const client = useQueryClient();
  const inUse = useInUse(() => {
    void client.refetchQueries({ queryKey: LIST }, { cancelRefetch: false });
  });
  // A poll that overlaps a save could briefly bring back the old state.
  const saving = useIsMutating({ mutationKey: LIST }) > 0;

  return useQuery({
    queryKey: LIST,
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

function toSummary({ notes, ...rest }: Task): TaskSummary {
  return { ...rest, hasNotes: notes !== "" };
}

function putInList(client: QueryClient, summary: TaskSummary) {
  client.setQueryData<TaskSummary[]>(LIST, (list) =>
    list?.some((t) => t.id === summary.id)
      ? list.map((t) => (t.id === summary.id ? summary : t))
      : list && [...list, summary],
  );
}

function removeFromList(client: QueryClient, id: string) {
  client.setQueryData<TaskSummary[]>(LIST, (list) => list?.filter((t) => t.id !== id));
}

/** Settings every save shares. The last one to finish fetches the true list. */
function useSaveOptions() {
  const client = useQueryClient();
  return {
    mutationKey: LIST,
    onSettled: () => {
      if (client.isMutating({ mutationKey: LIST }) === 1) void client.invalidateQueries({ queryKey: LIST });
    },
  };
}

export function useCreateTask() {
  const client = useQueryClient();
  return useMutation({
    ...useSaveOptions(),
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
    ...useSaveOptions(),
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
    ...useSaveOptions(),
    mutationFn: ({ task, action }: Undo) => taskClient.undo(task.id, action, task.version),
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
    ...useSaveOptions(),
    scope: { id: `complete-${id}` }, // Quick double taps are sent in order.
    mutationFn: (completed: boolean) => taskClient.setCompleted(id, completed),
    onMutate: async (completed) => {
      await client.cancelQueries({ queryKey: LIST });
      const before = client.getQueryData<TaskSummary[]>(LIST)?.find((t) => t.id === id);
      if (before) putInList(client, { ...before, completedAt: completed ? new Date().toISOString() : null });
      return before;
    },
    onSuccess: (answer, completed, before) => {
      if (answer.ok) {
        const { task } = answer;
        putInList(client, toSummary(task));
        if (completed && answer.changed) {
          toast(`Completed “${task.title}”`, () => undo({ task, action: "complete" }));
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
    ...useSaveOptions(),
    mutationFn: (id: string) => taskClient.remove(id),
    onSuccess: (answer, id) => {
      if (answer.ok) {
        const { task } = answer;
        toast(`Deleted “${task.title}”`, () => undo({ task, action: "delete" }));
      }
      if (answer.ok || answer.reason === "not_found") removeFromList(client, id);
    },
  });
}

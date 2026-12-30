"use client";

import { keepPreviousData, queryOptions, useIsMutating, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/toasts";
import type { Dashboard, DashboardChanges, DashboardSummary, NewDashboard } from "@/server/data";
import { useInUse } from "./browser-state";
import { dashboardClient, explainDashboard } from "./dashboard-client";
import { stay } from "./going";
import { deleteOptions, leaveLists, CONTENTS, DASHBOARDS, OPEN_DASHBOARD, PAGE_WAIT, saveOptions, SAVING } from "./refresh";
import { NO_CONNECTION, SignedOutError } from "./task-client";
import { TAGS } from "./use-tags";

const POLL_EVERY = 5000;

const listQuery = (client: QueryClient) =>
  queryOptions({
    queryKey: DASHBOARDS,
    queryFn: async () => {
      const answer = await dashboardClient.list();
      if (!answer.ok) throw new SignedOutError();
      client.setQueryData(TAGS, answer.tags); // Same request, so both stay in step.
      return answer.dashboards;
    },
    staleTime: POLL_EVERY,
    retry: (failures, error) => failures < 1 && !(error instanceof SignedOutError),
  });

/** Every dashboard, for choosing one. Undefined until it loads, unless it comes with the page. */
export const useDashboards = (initialData?: DashboardSummary[]) => useQuery({ ...listQuery(useQueryClient()), initialData });

/** Puts a chosen dashboard into words. */
export function useDashboardNames() {
  const { data: dashboards } = useDashboards();
  return (id: string | null) => (id ? (dashboards?.find((each) => each.id === id)?.title ?? "Unavailable") : "None");
}

/** How often to check again: not while something is saving, or nobody is looking. */
function usePolling(queryKey: string[]) {
  const client = useQueryClient();
  const inUse = useInUse(() => {
    void client.refetchQueries({ queryKey, type: "active" }, { cancelRefetch: false });
  });
  const saving = useIsMutating({ mutationKey: SAVING }) > 0;
  return { refetchInterval: inUse && !saving ? POLL_EVERY : (false as const), refetchOnWindowFocus: "always" as const };
}

/** The same list, kept fresh while someone is looking at it. */
export function useDashboardList(initialData?: DashboardSummary[]) {
  return useQuery({ ...listQuery(useQueryClient()), initialData, ...usePolling(DASHBOARDS) });
}

/** What is in a dashboard, kept fresh as well. */
export function useContents(id: string, inside: boolean) {
  return useQuery({
    queryKey: [...CONTENTS, id, inside],
    queryFn: async () => {
      const answer = await dashboardClient.contents(id, inside);
      if (answer.ok) return answer;
      if (answer.reason === "signed_out") throw new SignedOutError();
      throw new Error(answer.reason);
    },
    staleTime: POLL_EVERY,
    placeholderData: keepPreviousData, // Changing the view keeps what both have in common.
    retry: (failures, error) => failures < 1 && !(error instanceof SignedOutError),
    ...usePolling(CONTENTS),
  });
}

/** One dashboard with its text. Refreshed only after the chat may have changed it. */
export function useDashboard(id: string) {
  return useQuery({
    queryKey: [...OPEN_DASHBOARD, id],
    queryFn: () => dashboardClient.get(id),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnReconnect: false,
    retry: 1,
  });
}

const NONE = { own: { done: 0, total: 0 }, all: { done: 0, total: 0 } };

/** Shows it at once. The true progress follows, because every save fetches the list again. */
function putInList(client: QueryClient, { page: _page, pageFormat: _format, original: _original, ...rest }: Dashboard) {
  client.setQueryData<DashboardSummary[]>(DASHBOARDS, (list) => {
    if (!list) return list;
    const { progress, pinned } = list.find((each) => each.id === rest.id) ?? { progress: NONE, pinned: false };
    return [...list.filter((each) => each.id !== rest.id), { ...rest, progress, pinned }].sort((a, b) => a.title.localeCompare(b.title));
  });
}
const removeFromList = (client: QueryClient, id: string) =>
  client.setQueryData<DashboardSummary[]>(DASHBOARDS, (list) => list?.filter((each) => each.id !== id));

export function useCreateDashboard() {
  const client = useQueryClient();
  return useMutation({
    ...saveOptions(client),
    mutationFn: (dashboard: NewDashboard) => dashboardClient.create(dashboard),
    onSuccess: (answer) => {
      if (answer.ok) putInList(client, answer.dashboard);
    },
  });
}

export function useUpdateDashboard() {
  const client = useQueryClient();
  return useMutation({
    ...saveOptions(client),
    mutationFn: (save: { id: string; version: number; changes: DashboardChanges; takeOut?: boolean }) =>
      dashboardClient.update(save.id, save.version, save.changes, save.takeOut),
    onSuccess: (answer, { id }) => {
      if (answer.ok) putInList(client, answer.dashboard);
      else if (answer.reason === "not_found") removeFromList(client, id);
      else if (answer.reason === "unknown_tag") void client.invalidateQueries({ queryKey: TAGS });
    },
  });
}

/** Shows at once, and goes back if it can't be saved. */
export function usePinDashboard() {
  const client = useQueryClient();
  const toast = useToast();
  const show = (id: string, pinned: boolean) =>
    client.setQueryData<DashboardSummary[]>(DASHBOARDS, (list) =>
      list?.map((each) => (each.id === id ? { ...each, pinned } : each)),
    );
  return useMutation({
    ...saveOptions(client),
    scope: { id: "pin" }, // Quick double presses are sent in order.
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) => dashboardClient.pin(id, pinned),
    onMutate: async ({ id, pinned }) => {
      await client.cancelQueries({ queryKey: DASHBOARDS });
      show(id, pinned);
    },
    onSuccess: (answer, { id, pinned }) => {
      if (answer.ok) return;
      show(id, !pinned);
      toast(explainDashboard(answer));
    },
    onError: (_error, { id, pinned }) => {
      show(id, !pinned);
      toast(NO_CONNECTION);
    },
  });
}

export function useDeleteDashboard() {
  const client = useQueryClient();
  const toast = useToast();
  const { mutate: restore } = useMutation({
    ...saveOptions(client),
    mutationFn: (dashboard: Dashboard) => dashboardClient.restore(dashboard.id, dashboard.version),
    onMutate: (dashboard: Dashboard) => stay(dashboard),
    onSuccess: (answer, dashboard) => {
      if (answer.ok) putInList(client, answer.dashboard);
      else if (answer.reason === "conflict") toast(`Can’t undo: “${dashboard.title}” has changed since.`);
      else toast(explainDashboard(answer));
    },
    onError: (_error, dashboard) => toast(NO_CONNECTION, () => restore(dashboard)),
  });
  return useMutation({
    ...deleteOptions(client),
    mutationFn: (id: string) => dashboardClient.remove(id),
    onSuccess: (answer, id) => {
      if (answer.ok) {
        toast(`Deleted “${answer.dashboard.title}”. What was in it is kept.`, () => restore(answer.dashboard));
        leaveLists(client, { id }, () => removeFromList(client, id), PAGE_WAIT);
      } else if (answer.reason === "not_found") removeFromList(client, id);
    },
  });
}

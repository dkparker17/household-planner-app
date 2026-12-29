"use client";

import {
  keepPreviousData,
  queryOptions,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { useToast } from "@/components/toasts";
import type { Days, EventChanges, EventSummary, NewEvent, PlannerEvent } from "@/server/data";
import { useInUse } from "./browser-state";
import { eventClient, explainEvent, type CalendarItems } from "./event-client";
import { CALENDAR, saveOptions, SAVING } from "./refresh";
import { NO_CONNECTION, SignedOutError } from "./task-client";
import { TAGS } from "./use-tags";

const POLL_EVERY = 5000;

const calendarQuery = (days: Days | null) =>
  queryOptions({
    queryKey: [...CALENDAR, days],
    queryFn: async (): Promise<CalendarItems> => {
      const answer = await eventClient.calendar(days!);
      if (answer.ok) return { events: answer.events, finished: answer.finished };
      if (answer.reason === "signed_out") throw new SignedOutError();
      throw new Error(answer.reason);
    },
    staleTime: POLL_EVERY,
    retry: (failures, error) => failures < 1 && !(error instanceof SignedOutError),
  });

/** Events and finished tasks for some days, kept fresh while someone is looking. Waits while `days` is null. */
export function useCalendar(days: Days | null, initialData?: CalendarItems) {
  const client = useQueryClient();
  const inUse = useInUse(() => {
    void client.refetchQueries({ queryKey: CALENDAR, type: "active" }, { cancelRefetch: false });
  });
  const saving = useIsMutating({ mutationKey: SAVING }) > 0;
  return useQuery({
    ...calendarQuery(days),
    initialData,
    enabled: days !== null,
    placeholderData: keepPreviousData, // Changing month keeps the days both have in common.
    refetchInterval: inUse && !saving ? POLL_EVERY : false,
    refetchOnWindowFocus: "always",
  });
}

/** Fetches the months on either side, so moving to one shows it at once. */
export function useCalendarAhead(ranges: Days[]) {
  const client = useQueryClient();
  const key = JSON.stringify(ranges);
  useEffect(() => {
    for (const days of JSON.parse(key) as Days[]) void client.prefetchQuery(calendarQuery(days));
  }, [client, key]);
}

/** One event with its notes. Never refreshed while open, so it can't disturb typing. */
export function useEvent(id: string) {
  return useQuery({
    queryKey: ["event", id],
    queryFn: () => eventClient.get(id),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnReconnect: false,
    retry: 1,
  });
}

/** Changes the events in every range already loaded. The screen decides which days they belong on. */
function changeEvents(client: QueryClient, change: (events: EventSummary[]) => EventSummary[]) {
  client.setQueriesData<CalendarItems>({ queryKey: CALENDAR }, (items) =>
    items && { ...items, events: change(items.events) },
  );
}

function putEvent(client: QueryClient, { page, ...rest }: PlannerEvent) {
  const summary = { ...rest, hasPage: page !== "" };
  changeEvents(client, (events) =>
    events.some((event) => event.id === summary.id)
      ? events.map((event) => (event.id === summary.id ? summary : event))
      : [...events, summary],
  );
}

const dropEvent = (client: QueryClient, id: string) =>
  changeEvents(client, (events) => events.filter((event) => event.id !== id));

export function useCreateEvent() {
  const client = useQueryClient();
  return useMutation({
    ...saveOptions(client),
    mutationFn: (event: NewEvent) => eventClient.create(event),
    onSuccess: (answer) => {
      if (answer.ok) putEvent(client, answer.event);
      else if (answer.reason === "unknown_tag") void client.invalidateQueries({ queryKey: TAGS });
    },
  });
}

export function useUpdateEvent() {
  const client = useQueryClient();
  return useMutation({
    ...saveOptions(client),
    mutationFn: (save: { id: string; version: number; changes: EventChanges }) =>
      eventClient.update(save.id, save.version, save.changes),
    onSuccess: (answer, { id }) => {
      if (answer.ok) putEvent(client, answer.event);
      else if (answer.reason === "not_found") dropEvent(client, id);
      else if (answer.reason === "unknown_tag") void client.invalidateQueries({ queryKey: TAGS });
    },
  });
}

export function useDeleteEvent() {
  const client = useQueryClient();
  const toast = useToast();
  const { mutate: restore } = useMutation({
    ...saveOptions(client),
    mutationFn: (event: PlannerEvent) => eventClient.restore(event.id, event.version),
    onSuccess: (answer, event) => {
      if (answer.ok) putEvent(client, answer.event);
      else if (answer.reason === "conflict") toast(`Can’t undo: “${event.title}” has changed since.`);
      else toast(explainEvent(answer));
    },
    onError: (_error, event) => toast(NO_CONNECTION, () => restore(event)),
  });
  return useMutation({
    ...saveOptions(client),
    mutationFn: (id: string) => eventClient.remove(id),
    onSuccess: (answer, id) => {
      if (answer.ok) toast(`Deleted “${answer.event.title}”`, () => restore(answer.event));
      if (answer.ok || answer.reason === "not_found") dropEvent(client, id);
    },
  });
}

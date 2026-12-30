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
import type { Days, EventChanges, EventSummary, NewEvent, PlannerEvent, Which } from "@/server/data";
import { useInUse } from "./browser-state";
import { itemKey } from "./calendar";
import { formatDay, localDate } from "./dates";
import { eventClient, explainEvent, type CalendarItems } from "./event-client";
import { stay } from "./going";
import { CALENDAR, deleteOptions, leaveLists, saveOptions, SAVING } from "./refresh";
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

/** One event with its notes, or one date of a repeating event. Never refreshed while open, so it can't disturb typing. */
export function useEvent(id: string, date: string | null) {
  return useQuery({
    queryKey: ["event", id, date],
    queryFn: () => eventClient.get(id, date),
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

function putEvent(client: QueryClient, { page, pageFormat: _format, original: _original, ...rest }: PlannerEvent) {
  const summary = { ...rest, hasPage: page.length > 0 };
  changeEvents(client, (events) =>
    events.some((event) => itemKey(event) === itemKey(summary))
      ? events.map((event) => (itemKey(event) === itemKey(summary) ? summary : event))
      : [...events, summary],
  );
}

/** Shows a saved event. Only the server works out dates, so when all of them may have changed, this waits for them. */
async function showSaved(client: QueryClient, event: PlannerEvent) {
  const shown = client.getQueriesData<CalendarItems>({ queryKey: CALENDAR }).flatMap(([, items]) => items?.events ?? []);
  const repeated = shown.some((other) => other.id === event.id && other.date !== null);
  if (event.date === null && (event.repeats || repeated)) await client.invalidateQueries({ queryKey: CALENDAR });
  else putEvent(client, event);
}

/** Without a date, every date goes. */
const dropEvent = (client: QueryClient, id: string, date: string | null = null) =>
  changeEvents(client, (events) => events.filter((event) => event.id !== id || (date !== null && event.date !== date)));

const oneDate = (dates?: Which) => (dates?.scope === "one" ? dates.date : null);

export function useCreateEvent() {
  const client = useQueryClient();
  return useMutation({
    ...saveOptions(client),
    mutationFn: (event: NewEvent) => eventClient.create(event),
    onSuccess: async (answer) => {
      if (answer.ok) await showSaved(client, answer.event);
      else if (answer.reason === "unknown_tag") void client.invalidateQueries({ queryKey: TAGS });
    },
  });
}

export function useUpdateEvent() {
  const client = useQueryClient();
  return useMutation({
    ...saveOptions(client),
    mutationFn: (save: { id: string; version: number; changes: EventChanges; dates?: Which }) =>
      eventClient.update(save.id, save.version, save.changes, save.dates),
    onSuccess: async (answer, { id, dates }) => {
      if (answer.ok) await showSaved(client, answer.event);
      else if (answer.reason === "not_found") dropEvent(client, id, oneDate(dates));
      else if (answer.reason === "unknown_tag") void client.invalidateQueries({ queryKey: TAGS });
    },
  });
}

function describeDeleted({ title, date, when, repeats }: PlannerEvent): string {
  if (!repeats) return `Deleted “${title}”`;
  if (date === null) return `Deleted every “${title}”`;
  const day = when.allDay ? when.startDate : localDate(new Date(when.startsAt));
  return `Deleted “${title}” on ${formatDay(day, localDate(new Date()))}`;
}

export function useDeleteEvent() {
  const client = useQueryClient();
  const toast = useToast();
  const { mutate: restore } = useMutation({
    ...saveOptions(client),
    mutationFn: (event: PlannerEvent) => eventClient.restore(event.id, event.version, event.date ?? undefined),
    onMutate: ({ id, date }) => stay({ id, date }),
    onSuccess: async (answer, event) => {
      if (answer.ok) await showSaved(client, answer.event);
      else if (answer.reason === "conflict") toast(`Can’t undo: “${event.title}” has changed since.`);
      else toast(explainEvent(answer));
    },
    onError: (_error, event) => toast(NO_CONNECTION, () => restore(event)),
  });
  return useMutation({
    ...deleteOptions(client),
    mutationFn: ({ id, dates }: { id: string; dates?: Which }) => eventClient.remove(id, dates),
    onSuccess: (answer, { id, dates }) => {
      const date = oneDate(dates);
      if (answer.ok) {
        toast(describeDeleted(answer.event), () => restore(answer.event));
        leaveLists(client, { id, date }, () => dropEvent(client, id, date));
      } else if (answer.reason === "not_found") dropEvent(client, id, date);
    },
  });
}

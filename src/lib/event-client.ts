import type {
  Days,
  EventChanges,
  EventRefusal,
  EventSummary,
  NewEvent,
  PlannerEvent,
  TaskSummary,
} from "@/server/data";
import { send, type SignedOut } from "./task-client";

/** Finished tasks come with the events. Open ones are in the task list. */
export type CalendarItems = { events: EventSummary[]; finished: TaskSummary[] };

export const eventClient = {
  calendar: ({ from, to }: Days) => send<CalendarItems, EventRefusal>("GET", `/calendar?from=${from}&to=${to}`),
  get: (id: string) => send<{ event: PlannerEvent }, EventRefusal>("GET", `/events/${id}`),
  create: (event: NewEvent) => send<{ event: PlannerEvent }, EventRefusal>("POST", "/events", event),
  update: (id: string, version: number, changes: EventChanges) =>
    send<{ event: PlannerEvent }, EventRefusal>("PATCH", `/events/${id}`, { version, changes }),
  remove: (id: string) => send<{ event: PlannerEvent }, EventRefusal>("DELETE", `/events/${id}`, {}),
  restore: (id: string, version: number) =>
    send<{ event: PlannerEvent }, EventRefusal>("POST", `/events/${id}/undo`, { version }),
};

const EXPLANATIONS: Record<(EventRefusal | SignedOut)["reason"], string> = {
  not_found: "This event is unavailable.",
  conflict: "This event has changed since you last saw it.",
  invalid: "That couldn’t be saved. Check what you entered.",
  owner_only: "Only the person who added this event can change who sees it.",
  must_be_shared: "Only an event just for you can be private.",
  unknown_person: "That person isn’t in this household.",
  unknown_tag: "One of those tags has been deleted. Check the tags and save again.",
  ends_before_start: "The end has to be after the start.",
  which_dates: "This event repeats. Reload the page to choose which dates to change.",
  all_dates_only: "Who can see it, and how it repeats, are the same for every date.",
  too_long_to_repeat: "Each one has to be over before the next begins.",
  resets_dates: "Dates you changed on their own would be reset.",
  signed_out: "You’ve been signed out. Sign in again in another tab, then retry.",
};
export const explainEvent = (refusal: EventRefusal | SignedOut) => EXPLANATIONS[refusal.reason];

import type {
  Days,
  EventChanges,
  EventRefusal,
  EventSummary,
  NewEvent,
  PlannerEvent,
  TaskSummary,
  Which,
} from "@/server/data";
import { type AnyTime, explain, send } from "./task-client";

/** Finished tasks come with the events. Open ones are in the task list. */
export type CalendarItems = { events: EventSummary[]; finished: TaskSummary[] };

export const eventClient = {
  calendar: ({ from, to }: Days) => send<CalendarItems, EventRefusal>("GET", `/calendar?from=${from}&to=${to}`),
  /** With a date, a repeating event as it is on that date. */
  get: (id: string, date: string | null) =>
    send<{ event: PlannerEvent }, EventRefusal>("GET", `/events/${id}${date ? `?date=${date}` : ""}`),
  create: (event: NewEvent) => send<{ event: PlannerEvent }, EventRefusal>("POST", "/events", event),
  update: (id: string, version: number, changes: EventChanges, dates?: Which) =>
    send<{ event: PlannerEvent }, EventRefusal>("PATCH", `/events/${id}`, { version, changes, dates }),
  remove: (id: string, dates?: Which) =>
    send<{ event: PlannerEvent }, EventRefusal>("DELETE", `/events/${id}`, { dates }),
  restore: (id: string, version: number, date?: string) =>
    send<{ event: PlannerEvent }, EventRefusal>("POST", `/events/${id}/undo`, { version, date }),
};

const EXPLANATIONS: Record<(EventRefusal | AnyTime)["reason"], string> = {
  demo_limit: explain({ ok: false, reason: "demo_limit" }),
  not_found: "This event is unavailable.",
  conflict: "This event has changed since you last saw it.",
  invalid: "That couldn’t be saved. Check what you entered.",
  page_too_long: "These notes are too long to save. The limit is 100,000 characters, or 2,000 lines.",
  unknown_block: "Part of these notes has been removed since. Open them again.",
  owner_only: "Only the person who added this event can change who sees it.",
  unknown_dashboard: "That dashboard is unavailable. Choose another one.",
  private_dashboard: "Something shared can’t be in a private dashboard. Take it out first, or keep it private.",
  inside_itself: "A dashboard can’t be inside itself.",
  must_be_shared: "Only an event just for you can be private. If it repeats, that means on every date.",
  unknown_person: "That person isn’t in this household.",
  unknown_tag: "One of those tags has been deleted. Check the tags and save again.",
  ends_before_start: "Check the dates: it can’t end before it starts.",
  which_dates: "This event repeats. Reload the page to choose which dates to change.",
  all_dates_only: "Who can see it, how it repeats and its dashboard are the same for every date.",
  too_long_to_repeat: "Each one has to be over before the next begins.",
  resets_dates: "Dates you changed on their own would be reset.",
  signed_out: "You’ve been signed out. Sign in again in another tab, then retry.",
};
export const explainEvent = (refusal: EventRefusal | AnyTime) => EXPLANATIONS[refusal.reason];

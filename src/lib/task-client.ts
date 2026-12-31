import type {
  NewTag,
  NewTask,
  Refusal,
  Tag,
  TagRefusal,
  Task,
  TaskChanges,
  TaskSummary,
  UndoAction,
} from "@/server/data";

import { localDate } from "./dates";

export type SignedOut = { ok: false; reason: "signed_out" };
/** Only in the public demo, where each household can hold only so much. */
type DemoLimit = { ok: false; reason: "demo_limit" };
/** What any request can be answered with. */
export type AnyTime = SignedOut | DemoLimit;
type Answer<T, R = Refusal> = ({ ok: true } & T) | R | AnyTime;

export class SignedOutError extends Error {}

/** Refusals are returned, because the screen has to explain them. Broken connections throw. */
export async function send<T, R = Refusal>(method: string, path: string, body?: unknown, patience = 15_000): Promise<Answer<T, R>> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(patience),
  });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error(`Unexpected response: ${response.status}`);
  }
  const answer = await response.json();
  if (typeof answer?.ok !== "boolean") throw new Error(`Unexpected response: ${response.status}`);
  return answer;
}

export const taskClient = {
  list: () => send<{ tasks: TaskSummary[]; tags: Tag[] }>("GET", "/tasks"),
  get: (id: string) => send<{ task: Task }>("GET", `/tasks/${id}`),
  create: (task: NewTask) => send<{ task: Task }>("POST", "/tasks", task),
  update: (id: string, version: number, changes: TaskChanges) =>
    send<{ task: Task }>("PATCH", `/tasks/${id}`, { version, changes }),
  setCompleted: (id: string, completed: boolean) =>
    send<{ task: Task; changed: boolean; next?: string }>("PUT", `/tasks/${id}/completed`, {
      completed,
      today: localDate(new Date()), // For the next date of a task that repeats.
    }),
  remove: (id: string) => send<{ task: Task }>("DELETE", `/tasks/${id}`, {}),
  undo: (id: string, action: UndoAction, version: number) =>
    send<{ task: Task }>("POST", `/tasks/${id}/undo`, { action, version }),

  listTags: () => send<{ tags: Tag[] }>("GET", "/tags"),
  createTag: (tag: NewTag) => send<{ tag: Tag }, TagRefusal>("POST", "/tags", tag),
  updateTag: (id: string, changes: Partial<NewTag>) =>
    send<{ tag: Tag }, TagRefusal>("PATCH", `/tags/${id}`, changes),
  removeTag: (id: string) => send<{ tag: Tag }, TagRefusal>("DELETE", `/tags/${id}`, {}),
};

type AnyRefusal = Refusal | TagRefusal | AnyTime;

const EXPLANATIONS: Record<AnyRefusal["reason"], string> = {
  not_found: "This task is unavailable.",
  conflict: "This task has changed since you last saw it.",
  invalid: "That couldn’t be saved. Check what you entered.",
  page_too_long: "These notes are too long to save. The limit is 100,000 characters, or 2,000 lines.",
  unknown_block: "Part of these notes has been removed since. Open them again.",
  owner_only: "Only the person who added this task can change who sees it.",
  unknown_dashboard: "That dashboard is unavailable. Choose another one.",
  private_dashboard: "Something shared can’t be in a private dashboard. Take it out first, or keep it private.",
  inside_itself: "A dashboard can’t be inside itself.",
  must_be_shared: "Only a task for you or nobody can be private.",
  needs_due_date: "A task that repeats needs a due date.",
  time_needs_date: "A time needs a due date.",
  ends_before_start: "Check the dates: the last one can’t be before the due date.",
  unknown_assignee: "That person isn’t in this household.",
  unknown_tag: "One of those tags has been deleted. Check the tags and save again.",
  name_taken: "You already have a tag with that name.",
  demo_limit: "That’s more than this demo allows. Leave the demo and start a new one to go on.",
  signed_out: "You’ve been signed out. Sign in again in another tab, then retry.",
};

export const explain = (refusal: AnyRefusal) => EXPLANATIONS[refusal.reason];
export const NO_CONNECTION = "Couldn’t reach the planner. Check your connection and try again.";

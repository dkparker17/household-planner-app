import type { NewTask, Refusal, Task, TaskChanges, TaskSummary, UndoAction } from "@/server/data";

export type ClientRefusal = Refusal | { ok: false; reason: "signed_out" };
type Answer<T> = ({ ok: true } & T) | ClientRefusal;
export type TaskAnswer = Answer<{ task: Task }>;

/** Refusals are returned, because the screen has to explain them. Broken connections throw. */
async function send<T>(method: string, path: string, body?: unknown): Promise<Answer<T>> {
  const response = await fetch(`/api/tasks${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error(`Unexpected response: ${response.status}`);
  }
  const answer = await response.json();
  if (typeof answer?.ok !== "boolean") throw new Error(`Unexpected response: ${response.status}`);
  return answer;
}

export const taskClient = {
  list: () => send<{ tasks: TaskSummary[] }>("GET", ""),
  get: (id: string) => send<{ task: Task }>("GET", `/${id}`),
  create: (task: NewTask) => send<{ task: Task }>("POST", "", task),
  update: (id: string, version: number, changes: TaskChanges) =>
    send<{ task: Task }>("PATCH", `/${id}`, { version, changes }),
  setCompleted: (id: string, completed: boolean) =>
    send<{ task: Task; changed: boolean }>("PUT", `/${id}/completed`, { completed }),
  remove: (id: string) => send<{ task: Task }>("DELETE", `/${id}`, {}),
  undo: (id: string, action: UndoAction, version: number) =>
    send<{ task: Task }>("POST", `/${id}/undo`, { action, version }),
};

const EXPLANATIONS: Record<ClientRefusal["reason"], string> = {
  not_found: "This task is unavailable.",
  conflict: "This task has changed since you last saw it.",
  invalid: "That couldn’t be saved. Check the title and date.",
  owner_only: "Only the person who added this task can change who sees it.",
  must_be_shared: "Unassign the other person before making this private.",
  unknown_assignee: "That person isn’t in this household.",
  signed_out: "You’ve been signed out. Sign in again in another tab, then retry.",
};

export const explain = (refusal: ClientRefusal) => EXPLANATIONS[refusal.reason];
export const NO_CONNECTION = "Couldn’t reach the planner. Check your connection and try again.";

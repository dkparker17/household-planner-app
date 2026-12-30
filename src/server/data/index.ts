import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { cache } from "react";
import { type Appearance, isBrightness, isColorScheme } from "../../lib/appearance";
import { getAuth } from "../auth";
import { answerMessage, type ChatEvent } from "../chat/answer";
import { connectToClaude } from "../chat/claude";
import { getDb } from "../db/client";
import { getEnv } from "../env";
import * as activity from "./activity";
import { FROM_USER } from "./activity";
import * as chat from "./chat";
import { convertOldPages } from "./convert";
import * as dashboards from "./dashboards";
import * as events from "./events";
import { exportItem } from "./export";
import * as household from "./household";
import type { Days } from "./items";
import * as links from "./links";
import * as notes from "./notes";
import * as photos from "./photos";
import { findItems } from "./search";
import * as tags from "./tags";
import * as tasks from "./tasks";
import { undoBatch } from "./undo";
import { resolveViewer, type Viewer } from "./viewer";

// What the UI, and later Claude's tools, may use. Each function finds the viewer
// itself, so callers can neither forget the check nor choose who they are.

const getViewer = cache(async () => {
  const requestHeaders = await headers(); // First, so Next.js never prerenders these pages.
  return resolveViewer({ db: getDb(), auth: getAuth(), allowlist: getEnv().allowlist }, requestHeaders);
});

/** The signed-in member, or a redirect to sign-in. Call it in every page and action. */
export async function requireViewer(): Promise<Viewer> {
  const result = await getViewer();
  if (result.ok) return result.viewer;
  redirect(result.reason === "signed_out" ? "/sign-in" : `/sign-in?error=${result.reason}`);
}

export async function isSignedIn(): Promise<boolean> {
  return (await getViewer()).ok;
}

const BRIGHTNESS_COOKIE = "brightness";

/** How to draw the page, for its very first bytes. Also works for someone who isn't signed in. */
export const getAppearance = cache(async (): Promise<Appearance> => {
  const saved = (await cookies()).get(BRIGHTNESS_COOKIE)?.value;
  const brightness = isBrightness(saved) ? saved : "device";
  try {
    const result = await getViewer();
    return { brightness, colorScheme: result.ok ? await household.getColorScheme(getDb(), result.viewer) : "warm" };
  } catch {
    return { brightness, colorScheme: "warm" }; // The page itself reports what went wrong.
  }
});

export const getMembers = cache(async () => {
  const viewer = await requireViewer();
  return household.listMembers(getDb(), viewer);
});

/** People whose old notes this server has already seen converted. */
const converted = new Set<string>();

/** Converts notes from before pages had blocks, after the page has been sent. Remove it together with the old text. */
export async function convertOldNotes() {
  const viewer = await requireViewer();
  if (converted.has(viewer.userId)) return;
  after(async () => {
    try {
      if ((await convertOldPages(getDb(), viewer)) === 0) converted.add(viewer.userId);
    } catch {
      console.error("[notes] converting old notes failed"); // No details, because the error contains the note.
    }
  });
}

export async function getTasks() {
  const viewer = await requireViewer();
  return tasks.listTasks(getDb(), viewer);
}

/** Events for every date it could be somewhere in the world. The device picks out its own today. */
export async function getEventsAroundNow() {
  const viewer = await requireViewer();
  const day = (plus: number) => new Date(Date.now() + plus * 86_400_000).toISOString().slice(0, 10);
  const found = await events.listEvents(getDb(), viewer, { from: day(-1), to: day(1) });
  return found.ok ? found.events : [];
}

export async function getNotes() {
  const viewer = await requireViewer();
  return notes.listNotes(getDb(), viewer);
}

export async function getDashboards() {
  const viewer = await requireViewer();
  return dashboards.listDashboards(getDb(), viewer);
}

export async function getTags() {
  const viewer = await requireViewer();
  return tags.listTags(getDb(), viewer);
}

/**
 * For API routes. A page can redirect to sign-in, but a background request has
 * to be told, so the screen can say so without losing what was typed.
 */
async function asViewer<T>(run: (viewer: Viewer) => Promise<T>) {
  const result = await getViewer();
  return result.ok ? run(result.viewer) : { ok: false as const, reason: "signed_out" as const };
}

export const taskApi = {
  /** Tags come too, so one request every few seconds keeps both up to date. */
  list: () =>
    asViewer(async (v) => {
      const [taskList, tagList] = await Promise.all([tasks.listTasks(getDb(), v), tags.listTags(getDb(), v)]);
      return { ok: true as const, tasks: taskList, tags: tagList };
    }),
  get: (id: string) => asViewer((v) => tasks.getTask(getDb(), v, id)),
  // Request bodies are unchecked here. Every function below validates its own input.
  create: (input: unknown) => asViewer((v) => tasks.createTask(getDb(), v, input as tasks.NewTask)),
  update: (id: string, version: unknown, changes: unknown) =>
    asViewer((v) => tasks.updateTask(getDb(), v, id, version as number, changes as tasks.TaskChanges)),
  /** `today` is the date on the device, for the next date of a task that repeats. */
  setCompleted: (id: string, completed: unknown, today: unknown) =>
    asViewer((v) => tasks.setTaskCompleted(getDb(), v, id, completed as boolean, FROM_USER, today)),
  remove: (id: string) => asViewer((v) => tasks.deleteTask(getDb(), v, id)),
  undo: (id: string, action: unknown, version: unknown) =>
    asViewer((v) => tasks.undoTask(getDb(), v, id, action as tasks.UndoAction, version as number)),
};

/** What the calendar shows besides open tasks, which the task list already has. */
async function listCalendar(viewer: Viewer, days: Days) {
  const [found, finished] = await Promise.all([
    events.listEvents(getDb(), viewer, days),
    tasks.listFinishedTasks(getDb(), viewer, days),
  ]);
  if (!found.ok) return found;
  if (!finished.ok) return finished;
  return { ok: true as const, events: found.events, finished: finished.tasks };
}

export const calendarApi = {
  list: (from: unknown, to: unknown) =>
    asViewer((v) => listCalendar(v, { from: from as string, to: to as string })),
};

export const eventApi = {
  /** With a date, a repeating event as it is on that date. */
  get: (id: string, date?: string) => asViewer((v) => events.getEvent(getDb(), v, id, date)),
  create: (input: unknown) => asViewer((v) => events.createEvent(getDb(), v, input as events.NewEvent)),
  /** `dates` says which ones to change. A repeating event is refused without it. */
  update: (id: string, version: unknown, changes: unknown, dates: unknown) =>
    asViewer((v) =>
      events.updateEvent(
        getDb(),
        v,
        id,
        version as number,
        changes as events.EventChanges,
        FROM_USER,
        dates as events.Which,
      ),
    ),
  remove: (id: string, dates: unknown) =>
    asViewer((v) => events.deleteEvent(getDb(), v, id, FROM_USER, dates as events.Which)),
  restore: (id: string, version: unknown, date: unknown) =>
    asViewer((v) => events.restoreEvent(getDb(), v, id, version as number, date as string | undefined)),
};

export const noteApi = {
  list: () =>
    asViewer(async (v) => {
      const [noteList, tagList] = await Promise.all([notes.listNotes(getDb(), v), tags.listTags(getDb(), v)]);
      return { ok: true as const, notes: noteList, tags: tagList };
    }),
  get: (id: string) => asViewer((v) => notes.getNote(getDb(), v, id)),
  create: (input: unknown) => asViewer((v) => notes.createNote(getDb(), v, input as notes.NewNote)),
  update: (id: string, version: unknown, changes: unknown) =>
    asViewer((v) => notes.updateNote(getDb(), v, id, version as number, changes as notes.NoteChanges)),
  remove: (id: string) => asViewer((v) => notes.deleteNote(getDb(), v, id)),
  restore: (id: string, version: unknown) => asViewer((v) => notes.restoreNote(getDb(), v, id, version as number)),
};

export const dashboardApi = {
  list: () =>
    asViewer(async (v) => {
      const [dashboardList, tagList] = await Promise.all([dashboards.listDashboards(getDb(), v), tags.listTags(getDb(), v)]);
      return { ok: true as const, dashboards: dashboardList, tags: tagList };
    }),
  get: (id: string) => asViewer((v) => dashboards.getDashboard(getDb(), v, id)),
  contents: (id: string, inside: boolean) => asViewer((v) => dashboards.listContents(getDb(), v, id, { inside })),
  create: (input: unknown) => asViewer((v) => dashboards.createDashboard(getDb(), v, input as dashboards.NewDashboard)),
  /** `takeOut` says the person knows that making it private takes its shared items out. */
  update: (id: string, version: unknown, changes: unknown, takeOut: unknown) =>
    asViewer((v) =>
      dashboards.updateDashboard(getDb(), v, id, version as number, changes as dashboards.DashboardChanges, FROM_USER, {
        takeOut: takeOut as boolean | undefined,
      }),
    ),
  remove: (id: string) => asViewer((v) => dashboards.deleteDashboard(getDb(), v, id)),
  pin: (id: string, pinned: unknown) => asViewer((v) => dashboards.pinDashboard(getDb(), v, id, pinned as boolean)),
  restore: (id: string, version: unknown) => asViewer((v) => dashboards.restoreDashboard(getDb(), v, id, version as number)),
};

export const exportApi = {
  get: (item: links.ItemRef, date?: string) => asViewer((v) => exportItem(getDb(), v, item, date)),
};

export const linkApi = {
  list: (item: links.ItemRef) => asViewer((v) => links.listLinks(getDb(), v, item)),
  /** Answers with the links as they are now, so the screen needn't ask again. */
  set: (item: links.ItemRef, other: unknown, linked: unknown) =>
    asViewer(async (v) => {
      const result = await links.setLinked(getDb(), v, item, other as links.ItemRef, linked as boolean);
      return result.ok ? links.listLinks(getDb(), v, item) : result;
    }),
  find: (item: links.ItemRef, text: unknown) =>
    asViewer((v) => links.findToLink(getDb(), v, item, text as string)),
};

export const searchApi = {
  find: (text: unknown) => asViewer((v) => findItems(getDb(), v, text)),
};

export const tagApi = {
  list: () => asViewer(async (v) => ({ ok: true as const, tags: await tags.listTags(getDb(), v) })),
  create: (input: unknown) => asViewer((v) => tags.createTag(getDb(), v, input as tags.NewTag)),
  update: (id: string, input: unknown) =>
    asViewer((v) => tags.updateTag(getDb(), v, id, input as Partial<tags.NewTag>)),
  remove: (id: string) => asViewer((v) => tags.deleteTag(getDb(), v, id)),
};

export const photoApi = {
  get: (version: string) => asViewer((v) => photos.getPhoto(getDb(), v, version)),
  /** Always the viewer's own. There is no way to name anyone else. */
  save: (file: Uint8Array) => asViewer((v) => photos.savePhoto(getDb(), v, file)),
  remove: () => asViewer((v) => photos.removePhoto(getDb(), v)),
};

export const appearanceApi = {
  /** The color scheme is saved to the account. The brightness goes in a cookie, so it stays on this device. */
  update: ({ colorScheme, brightness }: Record<string, unknown>) =>
    asViewer(async (v) => {
      const known =
        (colorScheme === undefined || isColorScheme(colorScheme)) && (brightness === undefined || isBrightness(brightness));
      if (!known) return { ok: false as const, reason: "invalid" as const };
      if (colorScheme !== undefined) await household.setColorScheme(getDb(), v, colorScheme);
      if (brightness !== undefined) {
        // Set by the server, because Safari forgets a script's cookies after a week.
        (await cookies()).set(BRIGHTNESS_COOKIE, brightness, {
          maxAge: 60 * 60 * 24 * 400, // The longest browsers allow.
          httpOnly: true,
          sameSite: "lax",
          secure: process.env.NODE_ENV === "production",
        });
      }
      return { ok: true as const };
    }),
};

export const activityApi = {
  list: () => asViewer(async (v) => ({ ok: true as const, activity: await activity.listActivity(getDb(), v) })),
};

export const chatApi = {
  /** `available` is false until an API key is set. */
  list: () =>
    asViewer(async (v) => ({
      ok: true as const,
      available: getEnv().claude !== null,
      exchanges: await chat.listExchanges(getDb(), v),
    })),
  send: (id: unknown, text: unknown, timeZone: unknown, emit: (event: ChatEvent) => void) =>
    asViewer(async (v) => {
      const settings = getEnv().claude;
      if (!settings) return { ok: false as const, reason: "chat_off" as const };
      const deps = { db: getDb(), claude: connectToClaude(settings) };
      return answerMessage(deps, v, { id, text } as chat.NewMessage, timeZone, emit);
    }),
  decide: (id: string, approve: unknown, today: unknown) =>
    asViewer((v) => chat.decide(getDb(), v, id, approve as boolean, today)),
  /** Everything one message changed, including what was approved later. */
  undo: (id: string) => asViewer((v) => undoBatch(getDb(), v, id)),
};

export type { ChatEvent } from "../chat/answer";
export type { Activity } from "./activity";
export type { Confirmation, Decision, Exchange, Problem, SendRefusal } from "./chat";
export type { Contents, Dashboard, DashboardChanges, DashboardRefusal, DashboardSummary, NewDashboard, Progress } from "./dashboards";
export type {
  EventChanges,
  EventRefusal,
  EventSummary,
  EventWhen,
  NewEvent,
  Person,
  PlannerEvent,
  Which,
} from "./events";
export type { ExportedFile } from "./export";
export type { Member } from "./household";
export type { Days } from "./items";
export type { ItemRef, LinkedItem, LinkRefusal } from "./links";
export type { NewNote, Note, NoteChanges, NoteRefusal, NoteSummary } from "./notes";
export type { Match } from "./search";
export type { NewTag, Tag, TagRefusal } from "./tags";
export type { Assignee, NewTask, Refusal, Task, TaskChanges, TaskSummary, UndoAction } from "./tasks";
export type { BatchUndo } from "./undo";

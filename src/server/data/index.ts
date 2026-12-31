import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { cache } from "react";
import { type Appearance, isBrightness, isColorScheme } from "../../lib/appearance";
import { endSession, getAuth, getDemoAuth } from "../auth";
import { answerMessage, type ChatEvent } from "../chat/answer";
import { connectToClaude } from "../chat/claude";
import { looksHuman } from "../bot-check";
import { getDb } from "../db/client";
import { inOrder } from "../db/in-order";
import type { Database } from "../db/types";
import { visitorKey } from "../demo-visitor";
import { getEnv } from "../env";
import { withViewer } from "./access";
import * as activity from "./activity";
import { FROM_USER } from "./activity";
import * as chat from "./chat";
import { convertOldPages } from "./convert";
import * as dashboards from "./dashboards";
import { isDemoFull, removeExpiredDemos, startDemo } from "./demo";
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
import { otherDemoPerson, resolveDemoViewer, resolveViewer, type Viewer } from "./viewer";

// What the UI, and later Claude's tools, may use. Each function finds the viewer
// itself, so callers can neither forget the check nor choose who they are.

const getViewer = cache(async () => {
  const requestHeaders = await headers(); // First, so Next.js never prerenders these pages.
  const env = getEnv();
  return env.demo
    ? resolveDemoViewer({ db: getDb(), auth: getDemoAuth() }, requestHeaders)
    : resolveViewer({ db: getDb(), auth: getAuth(), allowlist: env.allowlist }, requestHeaders);
});

/** Whether this is the public demo. The screens leave out what it doesn't have. */
export const isDemo = () => getEnv().demo;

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
  if (isDemo()) return; // Every demo household is newer than that.
  const viewer = await requireViewer();
  if (converted.has(viewer.userId)) return;
  after(async () => {
    try {
      if ((await withViewer(getDb(), viewer, (db) => convertOldPages(db, viewer))) === 0) converted.add(viewer.userId);
    } catch {
      console.error("[notes] converting old notes failed"); // No details, because the error contains the note.
    }
  });
}

/** For pages. Sends anyone who isn't signed in to sign-in. */
async function asMember<T>(run: (viewer: Viewer, db: Database) => Promise<T>) {
  const viewer = await requireViewer();
  return withViewer(getDb(), viewer, (db) => run(viewer, db));
}

export async function getTasks() {
  return asMember((v, db) => tasks.listTasks(db, v));
}

/** Events for every date it could be somewhere in the world. The device picks out its own today. */
export async function getEventsAroundNow() {
  const day = (plus: number) => new Date(Date.now() + plus * 86_400_000).toISOString().slice(0, 10);
  const found = await asMember((v, db) => events.listEvents(db, v, { from: day(-1), to: day(1) }));
  return found.ok ? found.events : [];
}

export async function getNotes() {
  return asMember((v, db) => notes.listNotes(db, v));
}

export async function getDashboards() {
  return asMember((v, db) => dashboards.listDashboards(db, v));
}

export async function getTags() {
  return asMember((v, db) => tags.listTags(db, v));
}

/**
 * For API routes. A page can redirect to sign-in, but a background request has
 * to be told, so the screen can say so without losing what was typed.
 */
async function asViewer<T>(run: (viewer: Viewer, db: Database) => Promise<T>) {
  try {
    return await ifSignedIn((viewer) => withViewer(getDb(), viewer, (db) => run(viewer, db)));
  } catch (error) {
    if (isDemoFull(error)) return { ok: false as const, reason: "demo_limit" as const }; // The change was undone.
    throw error;
  }
}

/** For what must not hold a transaction open: waiting for Claude, or working on a picture. */
async function ifSignedIn<T>(run: (viewer: Viewer) => Promise<T>) {
  const result = await getViewer();
  return result.ok ? run(result.viewer) : { ok: false as const, reason: "signed_out" as const };
}

export const taskApi = {
  /** Tags come too, so one request every few seconds keeps both up to date. */
  list: () =>
    asViewer(async (v, db) => {
      const [taskList, tagList] = await inOrder([() => tasks.listTasks(db, v), () => tags.listTags(db, v)]);
      return { ok: true as const, tasks: taskList, tags: tagList };
    }),
  get: (id: string) => asViewer((v, db) => tasks.getTask(db, v, id)),
  // Request bodies are unchecked here. Every function below validates its own input.
  create: (input: unknown) => asViewer((v, db) => tasks.createTask(db, v, input as tasks.NewTask)),
  update: (id: string, version: unknown, changes: unknown) =>
    asViewer((v, db) => tasks.updateTask(db, v, id, version as number, changes as tasks.TaskChanges)),
  /** `today` is the date on the device, for the next date of a task that repeats. */
  setCompleted: (id: string, completed: unknown, today: unknown) =>
    asViewer((v, db) => tasks.setTaskCompleted(db, v, id, completed as boolean, FROM_USER, today)),
  remove: (id: string) => asViewer((v, db) => tasks.deleteTask(db, v, id)),
  undo: (id: string, action: unknown, version: unknown) =>
    asViewer((v, db) => tasks.undoTask(db, v, id, action as tasks.UndoAction, version as number)),
};

/** What the calendar shows besides open tasks, which the task list already has. */
async function listCalendar(db: Database, viewer: Viewer, days: Days) {
  const [found, finished] = await inOrder([
    () => events.listEvents(db, viewer, days),
    () => tasks.listFinishedTasks(db, viewer, days),
  ]);
  if (!found.ok) return found;
  if (!finished.ok) return finished;
  return { ok: true as const, events: found.events, finished: finished.tasks };
}

export const calendarApi = {
  list: (from: unknown, to: unknown) =>
    asViewer((v, db) => listCalendar(db, v, { from: from as string, to: to as string })),
};

export const eventApi = {
  /** With a date, a repeating event as it is on that date. */
  get: (id: string, date?: string) => asViewer((v, db) => events.getEvent(db, v, id, date)),
  create: (input: unknown) => asViewer((v, db) => events.createEvent(db, v, input as events.NewEvent)),
  /** `dates` says which ones to change. A repeating event is refused without it. */
  update: (id: string, version: unknown, changes: unknown, dates: unknown) =>
    asViewer((v, db) =>
      events.updateEvent(
        db,
        v,
        id,
        version as number,
        changes as events.EventChanges,
        FROM_USER,
        dates as events.Which,
      ),
    ),
  remove: (id: string, dates: unknown) =>
    asViewer((v, db) => events.deleteEvent(db, v, id, FROM_USER, dates as events.Which)),
  restore: (id: string, version: unknown, date: unknown) =>
    asViewer((v, db) => events.restoreEvent(db, v, id, version as number, date as string | undefined)),
};

export const noteApi = {
  list: () =>
    asViewer(async (v, db) => {
      const [noteList, tagList] = await inOrder([() => notes.listNotes(db, v), () => tags.listTags(db, v)]);
      return { ok: true as const, notes: noteList, tags: tagList };
    }),
  get: (id: string) => asViewer((v, db) => notes.getNote(db, v, id)),
  create: (input: unknown) => asViewer((v, db) => notes.createNote(db, v, input as notes.NewNote)),
  update: (id: string, version: unknown, changes: unknown) =>
    asViewer((v, db) => notes.updateNote(db, v, id, version as number, changes as notes.NoteChanges)),
  remove: (id: string) => asViewer((v, db) => notes.deleteNote(db, v, id)),
  restore: (id: string, version: unknown) => asViewer((v, db) => notes.restoreNote(db, v, id, version as number)),
};

export const dashboardApi = {
  list: () =>
    asViewer(async (v, db) => {
      const [dashboardList, tagList] = await inOrder([() => dashboards.listDashboards(db, v), () => tags.listTags(db, v)]);
      return { ok: true as const, dashboards: dashboardList, tags: tagList };
    }),
  get: (id: string) => asViewer((v, db) => dashboards.getDashboard(db, v, id)),
  contents: (id: string, inside: boolean) => asViewer((v, db) => dashboards.listContents(db, v, id, { inside })),
  create: (input: unknown) => asViewer((v, db) => dashboards.createDashboard(db, v, input as dashboards.NewDashboard)),
  /** `takeOut` says the person knows that making it private takes its shared items out. */
  update: (id: string, version: unknown, changes: unknown, takeOut: unknown) =>
    asViewer((v, db) =>
      dashboards.updateDashboard(db, v, id, version as number, changes as dashboards.DashboardChanges, FROM_USER, {
        takeOut: takeOut as boolean | undefined,
      }),
    ),
  remove: (id: string) => asViewer((v, db) => dashboards.deleteDashboard(db, v, id)),
  pin: (id: string, pinned: unknown) => asViewer((v, db) => dashboards.pinDashboard(db, v, id, pinned as boolean)),
  restore: (id: string, version: unknown) => asViewer((v, db) => dashboards.restoreDashboard(db, v, id, version as number)),
};

export const exportApi = {
  get: (item: links.ItemRef, date?: string) => asViewer((v, db) => exportItem(db, v, item, date)),
};

export const linkApi = {
  list: (item: links.ItemRef) => asViewer((v, db) => links.listLinks(db, v, item)),
  /** Answers with the links as they are now, so the screen needn't ask again. */
  set: (item: links.ItemRef, other: unknown, linked: unknown) =>
    asViewer(async (v, db) => {
      const result = await links.setLinked(db, v, item, other as links.ItemRef, linked as boolean);
      return result.ok ? links.listLinks(db, v, item) : result;
    }),
  find: (item: links.ItemRef, text: unknown) =>
    asViewer((v, db) => links.findToLink(db, v, item, text as string)),
};

export const searchApi = {
  find: (text: unknown) => asViewer((v, db) => findItems(db, v, text)),
};

export const tagApi = {
  list: () => asViewer(async (v, db) => ({ ok: true as const, tags: await tags.listTags(db, v) })),
  create: (input: unknown) => asViewer((v, db) => tags.createTag(db, v, input as tags.NewTag)),
  update: (id: string, input: unknown) =>
    asViewer((v, db) => tags.updateTag(db, v, id, input as Partial<tags.NewTag>)),
  remove: (id: string) => asViewer((v, db) => tags.deleteTag(db, v, id)),
};

export const photoApi = {
  get: (version: string) => ifSignedIn((v) => photos.getPhoto(getDb(), v, version)),
  /** Always the viewer's own. There is no way to name anyone else. */
  save: (file: Uint8Array) =>
    ifSignedIn(async (v) => (isDemo() ? { ok: false as const, reason: "no_photos_in_demo" as const } : photos.savePhoto(getDb(), v, file))),
  remove: () => ifSignedIn((v) => photos.removePhoto(getDb(), v)),
};

/** Signing in without an account. `getDemoAuth` throws in the household app, so none of this works there. */
export const demoApi = {
  start: async (visitor: unknown) => {
    const auth = getDemoAuth();
    if (!(await looksHuman())) return { ok: false as const, reason: "demo_bot" as const };
    const from = await headers();
    const started = await startDemo(getDb(), visitorKey(from, getEnv().BETTER_AUTH_SECRET), visitor);
    if (!started.ok) return started;
    await auth.api.signInAs({ body: { userId: started.viewer.userId }, headers: from });
    return { ok: true as const };
  },
  cleanUp: async () => {
    console.log(`[demo] deleted ${await removeExpiredDemos(getDb())} ended households`);
    return { ok: true as const };
  },
  switchPerson: () =>
    ifSignedIn(async (v) => {
      const auth = getDemoAuth();
      const other = await otherDemoPerson(getDb(), v);
      if (!other) return { ok: false as const, reason: "signed_out" as const };
      const from = await headers();
      await endSession(from);
      await auth.api.signInAs({ body: { userId: other }, headers: from });
      return { ok: true as const };
    }),
};

export const appearanceApi = {
  /** The color scheme is saved to the account. The brightness goes in a cookie, so it stays on this device. */
  update: ({ colorScheme, brightness }: Record<string, unknown>) =>
    ifSignedIn(async (v) => {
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
  list: () => asViewer(async (v, db) => ({ ok: true as const, activity: await activity.listActivity(db, v) })),
};

export const chatApi = {
  /** `available` is false until an API key is set. */
  list: () =>
    asViewer(async (v, db) => ({
      ok: true as const,
      available: getEnv().claude !== null,
      exchanges: await chat.listExchanges(db, v),
    })),
  send: (id: unknown, text: unknown, timeZone: unknown, emit: (event: ChatEvent) => void) =>
    ifSignedIn(async (v) => {
      const settings = getEnv().claude;
      if (!settings) return { ok: false as const, reason: "chat_off" as const };
      const deps = { db: getDb(), claude: connectToClaude(settings) };
      return answerMessage(deps, v, { id, text } as chat.NewMessage, timeZone, emit);
    }),
  decide: (id: string, approve: unknown, today: unknown) =>
    asViewer((v, db) => chat.decide(db, v, id, approve as boolean, today)),
  /** Everything one message changed, including what was approved later. */
  undo: (id: string) => asViewer((v, db) => undoBatch(db, v, id)),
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
export type { DemoRefusal } from "./viewer";
export type { NewTag, Tag, TagRefusal } from "./tags";
export type { Assignee, NewTask, Refusal, Task, TaskChanges, TaskSummary, UndoAction } from "./tasks";
export type { BatchUndo } from "./undo";

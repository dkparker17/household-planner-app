import type { Activity, Confirmation, EventWhen, Exchange, Member, NewEvent, Problem, Tag } from "@/server/data";
import type { ChatRefusal } from "./chat-client";
import { dayAndTime, eventDays, repeatText } from "./calendar";
import { formatClock, formatDay, formatDue, localDate } from "./dates";
import { plainText, type Block, type BlockEdit } from "./page";
import type { TaskRepeats } from "./repeats";
import { isTimeZone, momentIn, originalTime } from "./time-zone";

// Everything the chat says about changes is worded here, from saved data and never from Claude's reply.

const PROBLEMS: Record<Problem, string> = {
  setup: "Chat needs attention: check the Claude API key and credit.",
  unavailable: "Claude is busy or can’t be reached. Try again in a few minutes.",
  declined: "Claude couldn’t help with that one.",
  too_long: "That turned out too long to answer. Try asking for less at once.",
  timeout: "That took too long, so it was stopped.",
  interrupted: "This was interrupted before it finished.",
  error: "Something went wrong with this answer.",
};
export const explainProblem = (problem: Problem | null) => PROBLEMS[problem ?? "error"];

const REFUSALS: Record<ChatRefusal["reason"], string> = {
  invalid: "That message couldn’t be sent.",
  already_sent: "That message was already sent.",
  busy: "Claude is still answering your last message.",
  daily_limit: "You’ve reached today’s limit of 40 messages. Try again later.",
  chat_off: "Chat isn’t turned on yet.",
  signed_out: "You’ve been signed out. Sign in again in another tab, then retry.",
};
export const explainRefusal = (refusal: ChatRefusal) => REFUSALS[refusal.reason];

/** "a, b and c" */
export function listed(words: string[]): string {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

const FIELDS: Record<string, string> = {
  title: "title",
  notes: "notes",
  dueDate: "due date",
  dueTime: "time",
  priority: "priority",
  assigneeId: "person",
  forBoth: "person",
  visibility: "who can see it",
  tagIds: "tags",
  location: "place",
  page: "notes",
  blocks: "notes",
  blocksFormat: "notes",
  blocksText: "notes",
  personId: "person",
  allDay: "time",
  startsAt: "time",
  endsAt: "time",
  timeZone: "time",
  startDate: "time",
  endDate: "time",
  repeats: "how it repeats",
  repeatInterval: "how it repeats",
  repeatUntil: "how it repeats",
  dashboardId: "dashboard",
  parentId: "dashboard it is in",
  icon: "icon",
  goal: "goal",
};
/** Moving an event can change several fields at once, so each word is used only once. */
const fields = (names: string[], type: Activity["itemType"]) => {
  const words = names.map((name) => FIELDS[name] ?? "").filter(Boolean);
  // A note's or dashboard's page is its text, not notes about something else.
  return listed([...new Set(words.map((word) => ((type === "note" || type === "dashboard") && word === "notes" ? "text" : word)))]) || "details";
};

/** Whether it changed single dates of a repeating event. A change to all dates can reset some, which needs no mention. */
const onlyDates = ({ action, changed, dates }: Activity) =>
  action === "update" && dates.length > 0 && changed.every((name) => name === "dates");

/** "Tue, Jan 12 and Tue, Jan 19", or "4 dates". */
const days = (dates: string[], today: string) =>
  dates.length > 3 ? `${dates.length} dates` : listed(dates.sort().map((date) => formatDay(date, today)));

/** Which single dates were changed or deleted, as they are after the last of these changes. */
function dateWords(changes: Activity[], today: string): string[] {
  const deleted = new Map(changes.filter(onlyDates).flatMap((c) => c.dates.map((d) => [d.date, d.deleted] as const)));
  const which = (gone: boolean) => [...deleted.keys()].filter((date) => deleted.get(date) === gone);
  return [
    ...(which(false).length > 0 ? [`Changed ${days(which(false), today)}`] : []),
    ...(which(true).length > 0 ? [`Deleted ${days(which(true), today)}`] : []),
  ];
}

export type ChangeLine = { id: string; what: string; title: string; undone: boolean };

/** One line per item: what this message did to it, in total. Expects the oldest change first. */
export function summarize(changes: Activity[], today: string): ChangeLine[] {
  const ids = [...new Set(changes.map((change) => change.itemId))];
  return ids.map((id) => {
    const all = changes.filter((change) => change.itemId === id);
    const lastUndo = all.findLastIndex((change) => change.action === "undo");
    const undone = lastUndo === all.length - 1;
    const made = undone ? all.filter((change) => change.action !== "undo") : all.slice(lastUndo + 1);
    const did = (action: Activity["action"]) => made.some((change) => change.action === action);
    const edited = [...new Set(made.flatMap((change) => (change.action === "update" && !onlyDates(change) ? change.changed : [])))];
    const isLink = all[0].itemType === "link";
    const what = did("delete")
      ? isLink
        ? "Unlinked"
        : "Deleted"
      : did("create")
        ? isLink
          ? "Linked"
          : "Added"
        : [
            edited.length > 0 && `Changed ${fields(edited, all[0].itemType)}`,
            ...dateWords(made, today),
            did("complete") && "Completed",
            did("reopen") && "Marked not done",
          ]
            .filter(Boolean)
            .join(", ");
    return { id, what, title: all[0].title, undone };
  });
}

/** "an event" or "a task". */
const named = (title: string | null | undefined, type: Activity["itemType"] | "item") =>
  title ? `“${title}”` : `${type === "event" || type === "item" ? "an" : "a"} ${type} that’s no longer available`;
const quoted = (names: string[]) => listed(names.map((name) => `“${name}”`));

/** A time that isn't saved yet, on this device's clock. */
function describeWhen(input: NewEvent["when"], today: string): string {
  if (!input.allDay && !isTimeZone(input.timeZone)) return "At a new time"; // An outdated device.
  const when: EventWhen = input.allDay
    ? input
    : {
        allDay: false,
        startsAt: momentIn(input.start, input.timeZone),
        endsAt: momentIn(input.end, input.timeZone),
        timeZone: input.timeZone,
      };
  const elsewhere = when.allDay ? "" : originalTime(when.startsAt, when.timeZone);
  return `${dayAndTime(when, today)}${elsewhere && ` (${elsewhere})`}`;
}

type Held = Confirmation["changes"][number];
/** A change to one item. A whole draft is worded in `plan-words.ts`. */
type HeldItem = Exclude<Held, { type: "dashboard" }>;

/** Exactly which dates of a repeating event the button affects. Empty for anything that happens once. */
function describeDates(change: HeldItem, today: string): string[] {
  if (!("dates" in change) || !change.dates) return [];
  const { dates, about } = change;
  if (dates.scope === "one") return [about ? `Only ${dayAndTime(about.when, today)}` : "Only one date"];
  const details = [`All dates, including past ones${about ? ` (${repeatText(about.repeats, today).toLowerCase()})` : ""}`];
  if (change.action === "update" && change.resets) {
    const many = change.resets === 1 ? "1 date" : `${change.resets} dates`;
    details.push(`${many} changed or deleted separately will be reset`);
  }
  return details;
}
const short = (words: string) => (words.length > 200 ? `${words.slice(0, 200).toWellFormed()}…` : words);
const inOneLine = (blocks: Block[]) => short(plainText(blocks).replaceAll("\n", ", "));

/** What Claude would write in the notes, or in a note's text, and how much it would take out. */
function describeEdits(edits: BlockEdit[], where: string): string[] {
  const parts = (number: number) => (number === 1 ? "1 part" : `${number} parts`);
  const text = (action: BlockEdit["action"]) =>
    inOneLine(edits.filter((edit) => edit.action === action).flatMap((edit) => edit.blocks));
  const count = (action: BlockEdit["action"]) => edits.filter((edit) => edit.action === action).length;
  return [
    ...(count("insert_after") ? [`Add to the ${where}: “${text("insert_after")}”`] : []),
    ...(count("replace") ? [`Change ${parts(count("replace"))} of the ${where} to: “${text("replace")}”`] : []),
    ...(count("remove") ? [`Remove ${parts(count("remove"))} of the ${where}`] : []),
  ];
}
/** What else deleting a task that repeats does. */
export const STOPS = "It also stops repeating";
type Known = { members: Member[]; tags: Tag[]; today: string };

/** Spells out what the button will do, with the new values, so nobody approves something they can't see. */
export function describeHeld(change: HeldItem, { members, tags, today }: Known): { what: string; details: string[] } {
  const name = named(change.title, change.type);
  const other = members.find((member) => !member.isViewer);
  const others = other ? other.name.trim().split(/\s+/)[0] : "the other person";
  const dates = describeDates(change, today);
  if (change.action === "delete") return { what: `Delete ${name}`, details: [...dates, ...(change.repeating ? [STOPS] : [])] };
  if (change.action === "complete") {
    return { what: change.completed ? `Complete ${name}` : `Mark ${name} as not done`, details: [] };
  }

  if (change.action === "tag") {
    return {
      what: `Create the ${change.newTags.length > 1 ? "tags" : "tag"} ${quoted(change.newTags)} for ${name}`,
      details: [...dates, `${others} can see every tag’s name`],
    };
  }

  const values = change.action === "create" ? change.input : change.changes;
  const details: string[] = [...dates];
  const where = change.type === "note" ? "text" : "notes";
  if (change.action === "update" && values.title !== undefined) details.push(`New title: “${values.title}”`);
  if (values.dueDate !== undefined) {
    const due = { dueDate: values.dueDate as string | null, dueTime: values.dueTime as string | null | undefined };
    details.push(due.dueDate ? `Due ${formatDue(due, today)}` : "No due date");
    // A new rule starts from the new date, and says so itself.
    if (change.action === "update" && change.repeating && values.dueDate && values.repeats === undefined) details.push("The dates after it move with it");
  }
  if (values.dueTime !== undefined && !values.dueDate) {
    if (values.dueTime) details.push(`Due at ${formatClock(String(values.dueTime))}`);
    else if (values.dueDate === undefined) details.push("No time");
  } else if (values.dueTime === null && change.action === "update") details.push("No time");
  if (values.when) {
    const when = describeWhen(values.when as NewEvent["when"], today);
    const moved = change.action === "update" && change.dates?.scope === "all" && change.about;
    // The times were given for one date, and the others follow it.
    details.push(moved ? `${formatDay(eventDays(moved).first, today)} becomes ${when}, and the others move by as much` : when);
  }
  if (values.repeats !== undefined) {
    details.push(values.repeats ? repeatText(values.repeats as TaskRepeats, today) : "Stops repeating");
  }
  const who = change.type === "event" ? values.person : values.assigneeId;
  if (who !== undefined) {
    const person = members.find((member) => member.id === who);
    if (who === "both") details.push("For both of you");
    else details.push(person ? `For ${person.isViewer ? "you" : others}` : "For nobody in particular");
  }
  if (values.priority !== undefined) details.push(values.priority === "high" ? "High priority" : "Normal priority");
  if (Array.isArray(values.tagIds)) {
    const names = tags.filter((tag) => (values.tagIds as string[]).includes(tag.id)).map((tag) => tag.name);
    details.push(names.length > 0 ? `Tags: ${names.join(", ")}` : "No tags");
  }
  if (change.newTags) details.push(`New ${change.newTags.length > 1 ? "tags" : "tag"}: ${change.newTags.join(", ")}`);
  if (values.location) details.push(`At ${values.location}`);
  else if (values.location === "" && change.action === "update") details.push("No place");
  if (Array.isArray(values.page)) {
    if (values.page.length > 0) {
      const added = change.type === "note" ? `Text: “${inOneLine(values.page as Block[])}”` : "With notes";
      details.push(change.action === "create" ? added : `Replace the ${where}`);
    }
    else if (change.action === "update") details.push(`Clear the ${where}`);
  }
  if (Array.isArray(values.edits)) details.push(...describeEdits(values.edits as BlockEdit[], where));

  if (change.action === "create") {
    return { what: `Add ${name}`, details: [values.visibility === "private" ? "Private" : "Shared", ...details] };
  }
  if (values.visibility === "shared") return { what: `Share ${name} with ${others}`, details };
  if (values.visibility === "private") details.push(`Hidden from ${others}`);
  return { what: `Change ${name}`, details };
}

/** Says what the button does instead of a bare "OK". */
export function approveLabel(changes: Held[]): string {
  if (changes.length === 1 && changes[0].action === "build") return "Create dashboard";
  if (changes.length === 1 && changes[0].action === "rework") {
    // Deleting is named on the button itself, so nobody presses it for the other changes alone.
    const { deleted } = changes[0].plan;
    if (deleted.length === 0) return "Save changes";
    const noun = deleted.every(({ type }) => type === "task") ? "task" : deleted.every(({ type }) => type === "event") ? "event" : "item";
    return `Save and delete ${deleted.length} ${noun}${deleted.length > 1 ? "s" : ""}`;
  }
  const all = (test: (change: Held) => boolean) => changes.every(test);
  const many = changes.length > 1 ? ` ${changes.length}` : "";
  const [first] = changes;
  const one = all((c) => c.type === first.type) ? first.type : "item";
  const noun = many ? `${one}s` : one;
  if (all((c) => c.action === "delete")) {
    const scopes = changes.map((c) => ("dates" in c ? c.dates?.scope : undefined));
    if (scopes.every((scope) => scope === "one")) return many ? `Delete${many} dates` : "Delete this date";
    if (scopes.every((scope) => scope === "all") && !many) return "Delete all dates";
  }
  if (all((c) => c.action === "delete")) return `Delete${many} ${noun}`;
  if (all((c) => c.action === "create")) return `Add${many} ${noun}`;
  if (all((c) => c.action === "tag")) {
    const names = new Set(changes.flatMap((c) => (c.action === "tag" ? c.newTags.map((tag) => tag.toLowerCase()) : [])));
    return names.size > 1 ? `Create ${names.size} tags` : "Create tag";
  }
  if (!many && first.action === "update" && first.changes.visibility === "shared") return `Share ${noun}`;
  return many ? `Approve${many} changes` : "Approve change";
}

/** Which approved changes couldn't be made. Empty if all of them were. */
export function explainRefused(changes: Held[], refused: { index: number; reason: string }[]): string {
  if (refused.length === 0) return "";
  const rework = refused.length === 1 && changes[refused[0].index].action === "rework";
  if (rework) return "Nothing was saved, because something in it changed since. Ask Claude to look again.";
  const parts = refused.map(({ index, reason }) =>
    reason === "conflict"
      ? `${named(changes[index].title, changes[index].type)} (changed since)`
      : named(changes[index].title, changes[index].type),
  );
  return `Not done: ${listed(parts)}.`;
}

export function explainSkipped(exchange: Exchange, skipped: { id: string; latest: { title: string } | null }[]): string {
  if (skipped.length === 0) return "";
  const titles = skipped.map(({ id, latest }) => {
    const change = exchange.changes.find((change) => change.itemId === id);
    return named(latest?.title ?? change?.title, change?.itemType ?? "item");
  });
  return `Left as it is, because it changed since: ${listed(titles)}.`;
}

const DID: Record<Activity["action"], string> = {
  create: "added",
  update: "changed",
  complete: "completed",
  reopen: "marked not done:",
  delete: "deleted",
  restore: "brought back",
  undo: "undid a change to",
};

const DID_LINK: Partial<typeof DID> = {
  create: "linked",
  delete: "unlinked",
  undo: "undid a change to the link between",
};

/** For example: who "Claude, for you", did "changed", title, and detail "due date". */
export function describeActivity(entry: Activity, members: Member[], today: string) {
  const actor = members.find((member) => member.id === entry.actorId);
  const person = !actor ? "Someone" : actor.isViewer ? "You" : actor.name.trim().split(/\s+/)[0];
  return {
    actor,
    who: entry.source === "claude" ? `Claude, for ${person === "You" ? "you" : person},` : person,
    did: onlyDates(entry) && entry.dates.every((date) => date.deleted) ? DID.delete : (entry.itemType === "link" && DID_LINK[entry.action]) || DID[entry.action],
    detail: onlyDates(entry)
      ? `only ${days(entry.dates.map(({ date }) => date), today)}`
      : entry.action === "update"
        ? fields(entry.changed, entry.itemType)
        : "",
  };
}

/** The time for today, and the day too for anything older. */
export function formatWhen(iso: string, today: string): string {
  const at = new Date(iso);
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at);
  const day = localDate(at);
  return day === today ? time : `${formatDay(day, today)}, ${time}`;
}

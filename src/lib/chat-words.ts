import type { Activity, Confirmation, EventWhen, Exchange, Member, NewEvent, Problem, Tag } from "@/server/data";
import type { ChatRefusal } from "./chat-client";
import { dayAndTime } from "./calendar";
import { formatDay, localDate } from "./dates";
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
  priority: "priority",
  assigneeId: "person",
  forBoth: "person",
  visibility: "who can see it",
  tagIds: "tags",
  location: "place",
  page: "notes",
  personId: "person",
  allDay: "time",
  startsAt: "time",
  endsAt: "time",
  timeZone: "time",
  startDate: "time",
  endDate: "time",
  repeats: "how it repeats",
  repeatUntil: "how it repeats",
};
/** Moving an event can change several fields at once, so each word is used only once. */
const fields = (names: string[]) =>
  // Changes to all dates can reset some, which needs no mention.
  names.length === 1 && names[0] === "dates" ? "one date" : listed([...new Set(names.map((name) => FIELDS[name] ?? "").filter(Boolean))]) || "details";

export type ChangeLine = { id: string; what: string; title: string; undone: boolean };

/** One line per item: what this message did to it, in total. Expects the oldest change first. */
export function summarize(changes: Activity[]): ChangeLine[] {
  const ids = [...new Set(changes.map((change) => change.itemId))];
  return ids.map((id) => {
    const all = changes.filter((change) => change.itemId === id);
    const lastUndo = all.findLastIndex((change) => change.action === "undo");
    const undone = lastUndo === all.length - 1;
    const made = undone ? all.filter((change) => change.action !== "undo") : all.slice(lastUndo + 1);
    const did = (action: Activity["action"]) => made.some((change) => change.action === action);
    const edited = [...new Set(made.flatMap((change) => (change.action === "update" ? change.changed : [])))];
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
            edited.length > 0 && `Changed ${fields(edited)}`,
            did("complete") && "Completed",
            did("reopen") && "Marked not done",
          ]
            .filter(Boolean)
            .join(", ");
    return { id, what, title: all[0].title, undone };
  });
}

/** "an event" or "a task". */
const named = (title: string | null | undefined, type: "task" | "event" | "link" | "item") =>
  title ? `“${title}”` : `${type === "task" || type === "link" ? "a" : "an"} ${type} that’s no longer available`;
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
type Known = { members: Member[]; tags: Tag[]; today: string };

/** Spells out what the button will do, with the new values, so nobody approves something they can't see. */
export function describeHeld(change: Held, { members, tags, today }: Known): { what: string; details: string[] } {
  const name = named(change.title, change.type);
  const other = members.find((member) => !member.isViewer);
  const others = other ? other.name.trim().split(/\s+/)[0] : "the other person";
  if (change.action === "delete") return { what: `Delete ${name}`, details: [] };
  if (change.action === "complete") {
    return { what: change.completed ? `Complete ${name}` : `Mark ${name} as not done`, details: [] };
  }

  if (change.action === "tag") {
    return {
      what: `Create the ${change.newTags.length > 1 ? "tags" : "tag"} ${quoted(change.newTags)} for ${name}`,
      details: [`${others} can see every tag’s name`],
    };
  }

  const values = change.action === "create" ? change.input : change.changes;
  const details: string[] = [];
  if (change.action === "update" && values.title !== undefined) details.push(`New title: “${values.title}”`);
  if (values.dueDate !== undefined) {
    details.push(values.dueDate ? `Due ${formatDay(String(values.dueDate), today)}` : "No due date");
  }
  if (values.when) details.push(describeWhen(values.when as NewEvent["when"], today));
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
  const notes = change.type === "event" ? values.page : values.notes;
  if (notes) details.push(change.action === "create" ? "With notes" : "Replace the notes");
  else if (notes === "" && change.action === "update") details.push("Clear the notes");

  if (change.action === "create") {
    return { what: `Add ${name}`, details: [values.visibility === "private" ? "Private" : "Shared", ...details] };
  }
  if (values.visibility === "shared") return { what: `Share ${name} with ${others}`, details };
  if (values.visibility === "private") details.push(`Hidden from ${others}`);
  return { what: `Change ${name}`, details };
}

/** Says what the button does instead of a bare "OK". */
export function approveLabel(changes: Held[]): string {
  const all = (test: (change: Held) => boolean) => changes.every(test);
  const many = changes.length > 1 ? ` ${changes.length}` : "";
  const [first] = changes;
  const one = all((c) => c.type === first.type) ? first.type : "item";
  const noun = many ? `${one}s` : one;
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
export function describeActivity(entry: Activity, members: Member[]) {
  const actor = members.find((member) => member.id === entry.actorId);
  const person = !actor ? "Someone" : actor.isViewer ? "You" : actor.name.trim().split(/\s+/)[0];
  return {
    actor,
    who: entry.source === "claude" ? `Claude, for ${person === "You" ? "you" : person},` : person,
    did: (entry.itemType === "link" && DID_LINK[entry.action]) || DID[entry.action],
    detail: entry.action === "update" ? fields(entry.changed) : "",
  };
}

/** The time for today, and the day too for anything older. */
export function formatWhen(iso: string, today: string): string {
  const at = new Date(iso);
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at);
  const day = localDate(at);
  return day === today ? time : `${formatDay(day, today)}, ${time}`;
}

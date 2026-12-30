import "server-only";
import { repeatText } from "../../lib/calendar";
import { formatDay, formatDue } from "../../lib/dates";
import type { Block, StyledText } from "../../lib/page";
import { clockIn } from "../../lib/time-zone";
import { inOrder } from "../db/in-order";
import type { Database } from "../db/types";
import { toMarkdownText } from "../page/markdown";
import { getDashboard, type Dashboard } from "./dashboards";
import { getEvent, type EventWhen, type PlannerEvent } from "./events";
import { listMembers, type Member } from "./household";
import { listLinks, type ItemRef } from "./links";
import { getNote, type Note } from "./notes";
import { listTags } from "./tags";
import { getTask, type Task } from "./tasks";
import type { Viewer } from "./viewer";

/** A name and text for a `.md` file. The browser turns it into one. */
export type ExportedFile = { name: string; text: string };

const LOOK = { backgroundColor: "default", textColor: "default", textAlignment: "left" } as const;
const text = (value: string, bold = false): StyledText => ({
  type: "text",
  text: value.replace(/\s+/g, " "), // A line break would end the heading or list item.
  styles: bold ? { bold: true } : {},
});

/** The year is always given, because a file can be read years later. */
const day = (date: string) => formatDay(date, "");

/** In the time zone it was planned in, and says which, because the reader's could be another. */
function timeOf(when: EventWhen): string {
  if (when.allDay) return when.startDate === when.endDate ? day(when.startDate) : `${day(when.startDate)} – ${day(when.endDate)}`;
  const at = (iso: string) => {
    const [date, clock] = clockIn(iso, when.timeZone).split("T");
    const time = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", timeStyle: "short" }).format(new Date(`${date}T${clock}Z`));
    return { date: day(date), time };
  };
  const [start, end] = [at(when.startsAt), at(when.endsAt)];
  const until = start.date === end.date ? end.time : `${end.date}, ${end.time}`;
  return `${start.date}, ${start.time} – ${until} (${when.timeZone.replaceAll("_", " ")})`;
}

function peopleOf(who: string | null, members: Member[]): string {
  const people = members.filter((member) => who === "both" || member.id === who);
  return people.map((member) => member.name).join(" and ");
}

/** The details that have a value, in the order the file lists them. */
function detailsOf(item: Task | PlannerEvent | Note | Dashboard, members: Member[]): [string, string][] {
  if ("when" in item) {
    return [
      ["When", timeOf(item.when)],
      ["Repeats", item.repeats ? repeatText(item.repeats, "") : ""],
      ["Where", item.location],
      ["For", peopleOf(item.person, members)],
    ];
  }
  if ("dueDate" in item) {
    return [
      ["Due", formatDue(item, "")],
      ["Repeats", item.repeats ? repeatText(item.repeats, "") : ""],
      ["Priority", item.priority === "high" ? "High" : ""],
      ["Assigned to", peopleOf(item.assigneeId, members)],
      ["Done", item.completedAt ? "Yes" : ""],
    ];
  }
  return "goal" in item ? [["Goal", item.goal.replace(/\s+/g, " ")]] : [];
}

/** The title without anything a file system refuses. */
function fileName(title: string): string {
  const name = title
    .toWellFormed()
    .replace(/[\p{Cc}/\\:*?"<>|]+/gu, " ")
    .replace(/\s+/g, " ")
    .slice(0, 80)
    .toWellFormed()
    .replaceAll("\uFFFD", "")
    .replace(/^[. ]+|[. ]+$/g, "");
  return `${name || "Untitled"}.md`;
}

async function open(db: Database, viewer: Viewer, { type, id }: ItemRef, date?: string) {
  if (type === "event") {
    const found = await getEvent(db, viewer, id, date);
    return found.ok ? { ok: true as const, item: found.event } : found;
  }
  if (type === "note") {
    const found = await getNote(db, viewer, id);
    return found.ok ? { ok: true as const, item: found.note } : found;
  }
  if (type === "dashboard") {
    const found = await getDashboard(db, viewer, id);
    return found.ok ? { ok: true as const, item: found.dashboard } : found;
  }
  if (type !== "task") return { ok: false as const, reason: "invalid" as const };
  const found = await getTask(db, viewer, id);
  return found.ok ? { ok: true as const, item: found.task } : found;
}

/**
 * One item as Markdown: its title, details, tags, links and page. Built only from what the viewer
 * can open. Files get passed on, so a shared item's file leaves out its links to private items.
 */
export async function exportItem(
  db: Database,
  viewer: Viewer,
  ref: ItemRef,
  date?: string,
): Promise<{ ok: true; file: ExportedFile } | { ok: false; reason: "invalid" | "not_found" }> {
  const found = await open(db, viewer, ref, date);
  if (!found.ok) return { ok: false, reason: found.reason === "invalid" ? "invalid" : "not_found" };
  const { item } = found;
  const [members, tags, linked] = await inOrder([
    () => listMembers(db, viewer),
    () => listTags(db, viewer),
    () => listLinks(db, viewer, { type: ref.type, id: ref.id }),
  ]);
  const links = linked.ok ? linked.links.filter((link) => item.visibility === "private" || link.visibility === "shared") : [];
  const details = [
    ...detailsOf(item, members),
    ["Tags", tags.filter((tag) => item.tagIds.includes(tag.id)).map((tag) => tag.name).join(", ")],
    ["Links", links.map((link) => link.title).join("; ")],
  ].filter(([, value]) => value !== "");

  const blocks: Block[] = [
    { id: "title", type: "heading", props: { ...LOOK, level: 1, isToggleable: false }, content: [text(item.title)], children: [] },
    ...details.map(
      ([name, value], i): Block => ({
        id: `detail${i}`,
        type: "bulletListItem",
        props: LOOK,
        content: [text(`${name}:`, true), text(` ${value}`)],
        children: [],
      }),
    ),
    // Keeps a page that starts with a list from joining the one above.
    ...(details.length > 0 && item.page.length > 0 ? [{ id: "line", type: "divider", props: {}, children: [] } satisfies Block] : []),
    ...item.page,
  ];
  return { ok: true, file: { name: fileName(item.title), text: toMarkdownText(blocks) } };
}

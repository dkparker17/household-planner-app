import type { Confirmation, Exchange, Member, Tag } from "@/server/data";
import { describeHeld, STOPS, type ChangeLine } from "./chat-words";
import { formatDay } from "./dates";
import { isLive, LIVE_NAMES, type LiveBlock } from "./live-blocks";
import { plainText, type Block, type BlockEdit } from "./page";

// Puts a draft of a dashboard into words, from what would be saved. Everything in it has to be
// here, because the button approves all of it.

export type HeldPlan = Extract<Confirmation["changes"][number], { action: "build" }>;
type Plan = HeldPlan["plan"];
export type HeldRework = Extract<Confirmation["changes"][number], { action: "rework" }>;
type Rework = HeldRework["plan"];
type Known = { members: Member[]; tags: Tag[]; today: string };

export type PlanLine = { title: string; details: string[] };
export type PlanDashboard = {
  title: string;
  icon: Plan["dashboards"][number]["icon"];
  goal: string;
  /** The name of the one it is in, unless that is the main one. */
  inside: string | null;
  tags: string[];
  text: string[];
  tasks: PlanLine[];
  events: PlanLine[];
};

const FROM = { here: "", inside: "with everything inside", everywhere: "from the whole planner" };
const DATES = { any: "", today: "due today", week: "due within a week", month: "due within a month" };

function describeLive({ type, props }: LiveBlock, { members }: Known): string {
  const settings = props as Partial<Record<string, string | boolean>>;
  const person = members.find((member) => member.id === settings.person);
  const details = [
    FROM[settings.from as keyof typeof FROM],
    DATES[settings.dates as keyof typeof DATES],
    settings.byDay && "by day",
    settings.view === "week" && "by week",
    settings.tag && `tagged ${settings.tag}`,
    settings.person && `for ${person?.isViewer ? "you" : (person?.name.trim().split(/\s+/)[0] ?? "someone else")}`,
  ].filter(Boolean);
  return `[${LIVE_NAMES[type]}${details.length > 0 ? `: ${details.join(", ")}` : ""}]`;
}

const describeText = (page: Block[], known: Known) =>
  page.map((block) => (isLive(block) ? describeLive(block as LiveBlock, known) : plainText([block]))).filter(Boolean);

type NewTaskLine = Pick<Plan["tasks"][number], "title" | "dueDate" | "priority" | "assigneeId" | "repeats" | "page" | "tags">;
type NewEventLine = Omit<Plan["events"][number], "inside">;

/** The same words as for adding a single one, without who can see it, which is said once for all. */
function newLine(type: "task" | "event", title: string, input: Record<string, unknown>, page: Block[], tags: string[], known: Known): PlanLine {
  const { details } = describeHeld({ type, action: "create", title, input }, known);
  const notes = plainText(page);
  return { title, details: [...details.slice(1), ...(tags.length > 0 ? [`Tags: ${tags.join(", ")}`] : []), ...(notes ? [`Notes: “${notes}”`] : [])] };
}
const taskLine = ({ title, dueDate, priority, assigneeId, repeats, page, tags }: NewTaskLine, known: Known) =>
  newLine("task", title, { ...(dueDate && { dueDate }), ...(priority === "high" && { priority }), ...(assigneeId && { assigneeId }), ...(repeats && { repeats }) }, page, tags, known);
const eventLine = ({ title, when, person, location, repeats, page, tags }: NewEventLine, known: Known) =>
  newLine("event", title, { when, person, location, ...(repeats && { repeats }) }, page, tags, known);

/** The tags that approving would create, once each. */
function newTagsIn(used: string[], { tags }: Known): string[] {
  const isNew = (name: string) => !tags.some((tag) => tag.name.toLowerCase() === name.toLowerCase());
  return [...new Map(used.filter(isNew).map((name) => [name.toLowerCase(), name])).values()];
}
const tagsOnPage = (page: Block[]) => page.flatMap((block) => (isLive(block) && "tag" in block.props && block.props.tag ? [block.props.tag] : []));

export function describePlan({ visibility, dashboards, tasks, events }: Plan, known: Known) {
  const due = (task: Plan["tasks"][number]) => task.dueDate ?? "9999";
  const start = ({ when }: Plan["events"][number]) => (when.allDay ? when.startDate : when.start);
  const used = [...[...dashboards, ...tasks, ...events].flatMap((each) => each.tags), ...dashboards.flatMap(({ page }) => tagsOnPage(page))];

  return {
    visibility,
    newTags: newTagsIn(used, known),
    counts: { dashboards: dashboards.length, tasks: tasks.length, events: events.length },
    dashboards: dashboards.map(
      ({ title, icon, goal, inside, page, tags }, i): PlanDashboard => ({
        title,
        icon,
        goal,
        inside: inside ? dashboards[inside].title : null,
        tags,
        text: describeText(page, known),
        tasks: tasks
          .filter((task) => task.inside === i)
          .sort((a, b) => due(a).localeCompare(due(b)))
          .map((task) => taskLine(task, known)),
        events: events
          .filter((event) => event.inside === i)
          .sort((a, b) => start(a).localeCompare(start(b)))
          .map((event) => eventLine(event, known)),
      }),
    ),
  };
}

export type ReworkGroup = { heading: string; deletes?: true; lines: PlanLine[] };

/** Everything that approving changes to a saved dashboard would do. Deletions come first, so they are never missed. */
export function describeRework({ plan, title, names }: HeldRework, known: Known): { newTags: string[]; groups: ReworkGroup[] } {
  const { dashboards, tasks, events, changed, deleted } = plan;
  const called = (id: string, type: string) => (names[id] ? names[id] : `${type === "event" ? "An" : "A"} ${type} that’s no longer available`);
  const placed = (inside: string | number) => (typeof inside === "number" ? `“${dashboards[inside].title}”` : names[inside] ? `“${names[inside]}”` : "a dashboard that’s no longer available");
  const allDates = "All dates, including past ones";
  const { members } = known;
  const other = members.find((member) => !member.isViewer)?.name.trim().split(/\s+/)[0] ?? "the other person";
  /** Said only where it isn't in the dashboard itself, or can't be seen by the same people as the rest. */
  const extras = ({ inside, visibility }: Rework["tasks"][number] | Rework["events"][number] | Rework["dashboards"][number]) => [
    ...(inside === plan.id ? [] : [`In ${placed(inside)}`]),
    visibility === "private" ? `Private, so ${other} can’t see it` : "Shared",
  ];

  function changeLine({ type, id, version, changes, repeats, repeating, removes }: Rework["changed"][number]): PlanLine {
    const { tags, inside, edits, goal, icon, ...rest } = changes as {
      tags?: string[];
      inside?: string | number | null;
      edits?: BlockEdit[];
      goal?: string;
      icon?: string;
      title?: string;
    };
    const page = (action: BlockEdit["action"]) => describeText((edits ?? []).filter((edit) => edit.action === action).flatMap(({ blocks }) => blocks), known).join("\n");
    const details = [
      ...(repeats ? [allDates] : []),
      ...(type === "dashboard"
        ? rest.title === undefined ? [] : [`New name: “${rest.title}”`]
        : describeHeld({ type, action: "update", id, version, title: called(id, type), changes: rest, repeating }, known).details),
      ...(icon ? [`New icon: ${icon}`] : []),
      ...(goal === undefined ? [] : [goal ? `Goal: “${goal}”` : "No goal"]),
      ...(inside === undefined ? [] : [inside === null ? (type === "dashboard" ? "Taken out, so it stands on its own" : "Taken out of its dashboard, and kept") : `Moved to ${placed(inside)}`]),
      ...(tags ? [tags.length > 0 ? `Tags: ${tags.join(", ")}` : "No tags"] : []),
      // Such as a divider, which has no words to show.
      ...(edits && !removes && !page("replace") && !page("insert_after") ? ["Changes its text, but no words"] : []),
      ...(removes ? [`Text taken away: “${removes.join("\n")}”`] : []),
      ...(page("replace") ? [`In its place: “${page("replace")}”`] : []),
      ...(page("insert_after") ? [`New text: “${page("insert_after")}”`] : []),
    ];
    return { title: id === plan.id ? (title ?? called(id, type)) : called(id, type), details };
  }

  const count = (list: unknown[], noun: string) => `${list.length} ${noun}${list.length === 1 ? "" : "s"}`;
  const changedOf = (type: string) => changed.filter((each) => each.type === type);
  const deletedOf = (type: string) => deleted.filter((each) => each.type === type);
  const both = [deletedOf("task").length && count(deletedOf("task"), "task"), deletedOf("event").length && count(deletedOf("event"), "event")];
  const groups: ReworkGroup[] = [
    {
      heading: `Deletes ${both.filter(Boolean).join(" and ")}`,
      deletes: true,
      lines: deleted.map(({ type, id, repeats, repeating }) => ({ title: called(id, type), details: [...(repeats ? [allDates] : []), ...(repeating ? [STOPS] : [])] })),
    },
    { heading: "Changes to its page", lines: changedOf("dashboard").map(changeLine) },
    { heading: `Changes ${count(changedOf("task"), "task")}`, lines: changedOf("task").map(changeLine) },
    { heading: `Changes ${count(changedOf("event"), "event")}`, lines: changedOf("event").map(changeLine) },
    {
      heading: `Adds ${count(dashboards, "sub-dashboard")}`,
      lines: dashboards.map((each) => {
        const text = describeText(each.page, known).join("\n");
        return {
          title: each.title,
          details: [...extras(each), ...(each.goal ? [each.goal] : []), ...(each.tags.length > 0 ? [`Tags: ${each.tags.join(", ")}`] : []), ...(text ? [`Text: “${text}”`] : [])],
        };
      }),
    },
    { heading: `Adds ${count(tasks, "task")}`, lines: tasks.map((each) => withExtras(taskLine(each, known), extras(each))) },
    { heading: `Adds ${count(events, "event")}`, lines: events.map((each) => withExtras(eventLine(each, known), extras(each))) },
  ];
  const used = [
    ...[...dashboards, ...tasks, ...events].flatMap((each) => each.tags),
    ...dashboards.flatMap(({ page }) => tagsOnPage(page)),
    ...changed.flatMap(({ changes }) => [...((changes.tags as string[] | undefined) ?? []), ...((changes.edits as BlockEdit[] | undefined) ?? []).flatMap(({ blocks }) => tagsOnPage(blocks))]),
  ];
  return { newTags: newTagsIn(used, known), groups: groups.filter(({ lines }) => lines.length > 0) };
}
const withExtras = ({ title, details }: PlanLine, extras: string[]): PlanLine => ({ title, details: [...details, ...extras] });

/** "12 tasks, Mon, Jan 4 to Fri, Feb 12" */
export function countTasks({ tasks }: Plan, inside: number, today: string): string {
  const own = tasks.filter((task) => task.inside === inside);
  const days = own.flatMap((task) => task.dueDate ?? []).sort();
  const span = days.length === 0 ? "" : days[0] === days.at(-1) ? `, ${formatDay(days[0], today)}` : `, ${formatDay(days[0], today)} to ${formatDay(days.at(-1)!, today)}`;
  return `${own.length} ${own.length === 1 ? "task" : "tasks"}${span}`;
}

/** A draft is saved all at once, so the log can't say what came first. Puts dashboards first, then follows the draft. */
export function inPlanOrder({ changes, confirmation }: Exchange, lines: ChangeLine[]): ChangeLine[] {
  const titles = (confirmation?.changes ?? []).flatMap((change) => {
    if (change.action !== "build" && change.action !== "rework") return [];
    const { dashboards, tasks, events } = change.plan;
    const existing = change.action === "rework" ? [...change.plan.changed, ...change.plan.deleted].map(({ id }) => change.names[id] ?? "") : [];
    return [...[...dashboards, ...tasks, ...events].map(({ title }) => title), ...existing];
  });
  if (titles.length === 0) return lines;
  const isDashboard = (id: string) => changes.some((change) => change.itemId === id && change.itemType === "dashboard");
  const place = ({ id, title }: ChangeLine) => {
    const at = titles.indexOf(title);
    return (isDashboard(id) ? 0 : titles.length + 1) + (at === -1 ? titles.length : at);
  };
  return [...lines].sort((a, b) => place(a) - place(b));
}

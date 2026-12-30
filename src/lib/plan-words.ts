import type { Confirmation, Exchange, Member, Tag } from "@/server/data";
import { describeHeld, type ChangeLine } from "./chat-words";
import { formatDay } from "./dates";
import { isLive, LIVE_NAMES, type LiveBlock } from "./live-blocks";
import { plainText, type Block } from "./page";

// Puts a draft of a dashboard into words, from what would be saved. Everything in it has to be
// here, because the button approves all of it.

export type HeldPlan = Extract<Confirmation["changes"][number], { action: "build" }>;
type Plan = HeldPlan["plan"];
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

export function describePlan({ visibility, dashboards, tasks, events }: Plan, known: Known) {
  /** The same words as for adding a single one, without who can see it, which is said once for all. */
  function line(type: "task" | "event", title: string, input: Record<string, unknown>, page: Block[], tags: string[]): PlanLine {
    const { details } = describeHeld({ type, action: "create", title, input }, known);
    const notes = plainText(page);
    return { title, details: [...details.slice(1), ...(tags.length > 0 ? [`Tags: ${tags.join(", ")}`] : []), ...(notes ? [`Notes: “${notes}”`] : [])] };
  }
  const due = (task: Plan["tasks"][number]) => task.dueDate ?? "9999";
  const start = ({ when }: Plan["events"][number]) => (when.allDay ? when.startDate : when.start);
  const used = [
    ...[...dashboards, ...tasks, ...events].flatMap((each) => each.tags),
    ...dashboards.flatMap(({ page }) => page.flatMap((block) => (isLive(block) && "tag" in block.props && block.props.tag ? [block.props.tag] : []))),
  ];
  const isNew = (name: string) => !known.tags.some((tag) => tag.name.toLowerCase() === name.toLowerCase());
  const newTags = [...new Map(used.filter(isNew).map((name) => [name.toLowerCase(), name])).values()];

  return {
    visibility,
    newTags,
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
          .map(({ title, dueDate, priority, assigneeId, page, tags }) =>
            line(
              "task",
              title,
              { ...(dueDate && { dueDate }), ...(priority === "high" && { priority }), ...(assigneeId && { assigneeId }) },
              page,
              tags,
            ),
          ),
        events: events
          .filter((event) => event.inside === i)
          .sort((a, b) => start(a).localeCompare(start(b)))
          .map(({ title, when, person, location, repeats, page, tags }) =>
            line("event", title, { when, person, location, ...(repeats && { repeats }) }, page, tags),
          ),
      }),
    ),
  };
}

/** "12 tasks, Mon, Jan 4 to Fri, Feb 12" */
export function countTasks({ tasks }: Plan, inside: number, today: string): string {
  const own = tasks.filter((task) => task.inside === inside);
  const days = own.flatMap((task) => task.dueDate ?? []).sort();
  const span = days.length === 0 ? "" : days[0] === days.at(-1) ? `, ${formatDay(days[0], today)}` : `, ${formatDay(days[0], today)} to ${formatDay(days.at(-1)!, today)}`;
  return `${own.length} ${own.length === 1 ? "task" : "tasks"}${span}`;
}

/** A draft is saved all at once, so the log can't say what came first. Puts dashboards first, then follows the draft. */
export function inPlanOrder({ changes, confirmation }: Exchange, lines: ChangeLine[]): ChangeLine[] {
  const plans = confirmation?.changes.flatMap((change) => (change.action === "build" ? [change.plan] : [])) ?? [];
  if (plans.length === 0) return lines;
  const titles = plans.flatMap(({ dashboards, tasks, events }) => [...dashboards, ...tasks, ...events].map(({ title }) => title));
  const isDashboard = (id: string) => changes.some((change) => change.itemId === id && change.itemType === "dashboard");
  const place = ({ id, title }: ChangeLine) => {
    const at = titles.indexOf(title);
    return (isDashboard(id) ? 0 : titles.length + 1) + (at === -1 ? titles.length : at);
  };
  return [...lines].sort((a, b) => place(a) - place(b));
}

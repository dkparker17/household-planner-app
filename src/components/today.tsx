"use client";

import { useState } from "react";
import type { DashboardSummary, EventSummary, TaskSummary } from "@/server/data";
import { useHour, useToday, useTodayView } from "@/lib/browser-state";
import { itemKey, onDay, toEntries } from "@/lib/calendar";
import { formatDay, longDay } from "@/lib/dates";
import { knownTags } from "@/lib/draft";
import { greeting, thingsLeft } from "@/lib/greeting";
import { eventInView, groupTasks, hasAnyTag, inView, type Section } from "@/lib/today";
import { useDashboards } from "@/lib/use-dashboards";
import { useCalendar } from "@/lib/use-events";
import { useFresh } from "@/lib/use-fresh";
import { useLeaving } from "@/lib/use-leaving";
import { useTags } from "@/lib/use-tags";
import { useTaskList } from "@/lib/use-tasks";
import { AddFirst } from "./add-first";
import { firstName } from "./avatar";
import { Card } from "./card";
import { PinnedRow } from "./dashboard-card";
import { EventRow } from "./event-row";
import { InstallCard } from "./install";
import { OpenedItem, type OpenItem } from "./opened-item";
import { useMembers } from "./planner-provider";
import { EmptyState, LoadProblem } from "./screen";
import { SkeletonList } from "./skeleton";
import { Slide } from "./slide";
import { Switch } from "./switch";
import { TagFilter } from "./tag-filter";
import { TagManager } from "./tag-manager";
import { TaskRow } from "./task-row";

const VIEWS = { mine: "Mine", everyone: "Everyone" };
const SECTIONS: { key: Section; title: string; collapsed?: boolean }[] = [
  { key: "overdue", title: "Overdue" },
  { key: "today", title: "To do today" },
  { key: "upcoming", title: "Next 7 days" },
  { key: "undated", title: "No date" },
  { key: "later", title: "Later", collapsed: true },
  { key: "done", title: "Done today", collapsed: true },
];

type Props = { initialTasks: TaskSummary[]; initialEvents: EventSummary[]; initialDashboards: DashboardSummary[] };

const GREETING = "text-4xl font-semibold tracking-tight text-balance wrap-anywhere lg:text-5xl";
/** What is due comes first. The rest is further down, or below the events on a phone. */
const DUE: string[] = ["overdue", "today"];

export function Today({ initialTasks, initialEvents, initialDashboards }: Props) {
  const { viewer } = useMembers();
  const { data: tasks, error: taskError } = useTaskList(initialTasks);
  const today = useToday();
  const hour = useHour();
  const calendar = useCalendar(today ? { from: today, to: today } : null, { events: initialEvents, finished: [] });
  const events = calendar.data?.events ?? initialEvents;
  const error = taskError ?? calendar.error;
  const [view, setView] = useTodayView();
  const tags = useTags();
  const { data: dashboards } = useDashboards(initialDashboards);
  const [chosen, setChosen] = useState<string[]>([]);
  // What was pressed to open each dialog, so it can grow out of it.
  const [managing, setManaging] = useState<{ from: Element } | null>(null);
  const [opened, setOpened] = useState<{ item: OpenItem; from: Element | null } | null>(null);
  const { finish, isLeaving, asBefore } = useLeaving();
  const [fresh, seen] = useFresh(tasks);
  const [freshEvents, eventSeen] = useFresh(events, today ?? "");

  // The server doesn't know this device's date or saved view, so it can't draw the list.
  if (!today || !viewer) {
    return (
      <div data-roomy>
        <h1 className={GREETING}>
          <span className="sr-only">Today</span>&nbsp;
        </h1>
        <div className="mt-section">
          <SkeletonList label="Loading your tasks…" />
        </div>
      </div>
    );
  }

  const filter = knownTags(chosen, tags); // A deleted tag must not keep hiding things.
  // The server sends a day to spare on each side, because only the device knows its date.
  const eventsToday = onDay(toEntries(events, []), today).flatMap((entry) =>
    entry.kind === "event" && eventInView(entry.event, view, viewer.id) && hasAnyTag(entry.event, filter)
      ? [entry.event]
      : [],
  );
  const inThisView = tasks.filter((task) => inView(task, view, viewer.id));
  const visible = inThisView.filter((task) => hasAnyTag(task, filter));
  const sections = groupTasks(asBefore(visible), today);
  const pinned = dashboards?.filter((dashboard) => dashboard.pinned) ?? [];
  const aside = eventsToday.length > 0 || pinned.length > 0;
  const current = new Map(visible.map((task) => [task.id, task]));
  const open = (list: TaskSummary[]) => list.filter((task) => !task.completedAt).length;
  const othersOnly = open(inThisView) === 0 && open(tasks) > 0;
  const nothing = Object.values(sections).every((section) => section.length === 0);

  const section = ({ key, title, collapsed }: (typeof SECTIONS)[number]) => {
    const list = sections[key];
    if (list.length === 0 && key !== "today") return null;
    const rows = (
      <ul className="panel overflow-hidden">
        {list.map(({ id }) => {
          const task = current.get(id)!;
          return (
            <TaskRow
              key={id}
              task={task}
              today={today}
              leaving={isLeaving(task)}
              fresh={fresh.includes(id)}
              onSeen={() => seen(id)}
              onDone={() => finish(id)}
              onOpen={(from) => setOpened({ item: { type: "task", id }, from })}
            />
          );
        })}
      </ul>
    );
    if (collapsed) {
      return (
        <details key={key} className="panel card">
          <summary className="min-h-target cursor-pointer content-center font-semibold">
            {title} <span className="font-normal text-muted">{list.length}</span>
          </summary>
          {rows}
        </details>
      );
    }
    return (
      <Card key={key} title={title} count={open(list)} icon={key === "overdue" ? "warn" : undefined}>
        {list.length > 0 ? rows : <p className="pb-2 text-muted">Nothing due today.</p>}
      </Card>
    );
  };

  return (
    <div data-roomy className="arrive">
      <div className="mb-section flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div>
          <h1 className={GREETING}>
            {greeting(hour ?? 0)}, {firstName(viewer)}
          </h1>
          <p className="mt-2 text-muted">
            <span className="sm:hidden">{formatDay(today, today)}</span>
            <span className="max-sm:hidden">{longDay(today)}</span>. {thingsLeft(open(groupTasks(inThisView, today).today))}
          </p>
        </div>
        <Switch label="Whose tasks" options={VIEWS} value={view} onChange={setView} />
      </div>
      <TagFilter tags={tags} chosen={filter} onChange={setChosen}>
        <button
          type="button"
          onClick={(event) => setManaging({ from: event.currentTarget })}
          className="min-h-9 first:-ml-2 cursor-pointer px-2 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
        >
          {tags.length > 0 ? "Edit tags" : "Add tags"}
        </button>
      </TagFilter>
      {error && <LoadProblem error={error} />}
      <Slide at={Object.keys(VIEWS).indexOf(view)} className="@container">
        {/* On a phone: what is due, the day's events, then the rest. With more room, events and pins sit beside the tasks. */}
        <div
          className={`grid items-start gap-4 lg:gap-5 ${aside ? "@min-[46rem]:grid-cols-[1.35fr_1fr] @min-[46rem]:grid-rows-[auto_1fr]" : ""}`}
        >
          {nothing ? (
            <Empty filtered={filter.length > 0} othersOnly={othersOnly} />
          ) : (
            <div className="grid min-w-0 gap-4 lg:gap-5">
              {SECTIONS.filter(({ key }) => DUE.includes(key)).map(section)}
            </div>
          )}
          {aside && (
            <div className="grid min-w-0 gap-4 @min-[46rem]:col-start-2 @min-[46rem]:row-span-2 @min-[46rem]:row-start-1 lg:gap-5">
              {eventsToday.length > 0 && (
                <Card title="Events today">
                  <ul className="panel overflow-hidden">
                    {eventsToday.map((event) => (
                      <EventRow
                        key={itemKey(event)}
                        event={event}
                        today={today}
                        fresh={freshEvents.includes(itemKey(event))}
                        onSeen={() => eventSeen(itemKey(event))}
                        onOpen={(from) => setOpened({ item: { type: "event", id: event.id, date: event.date }, from })}
                      />
                    ))}
                  </ul>
                </Card>
              )}
              {pinned.length > 0 && (
                <Card title="Pinned">
                  <ul className="panel overflow-hidden">
                    {pinned.map((dashboard) => (
                      <PinnedRow key={dashboard.id} dashboard={dashboard} />
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )}
          <div className="grid min-w-0 gap-4 empty:hidden lg:gap-5">
            {SECTIONS.filter(({ key }) => !DUE.includes(key)).map(section)}
          </div>
        </div>
      </Slide>
      {/* Last, because a browser may only offer it after a while, and nothing should move under a finger. */}
      <InstallCard />
      {managing && <TagManager from={managing.from} onClose={() => setManaging(null)} />}
      {opened && <OpenedItem {...opened} today={today} onClose={() => setOpened(null)} />}
    </div>
  );
}

function Empty({ filtered, othersOnly }: { filtered: boolean; othersOnly: boolean }) {
  if (filtered) return <EmptyState>No tasks here with those tags.</EmptyState>;
  if (othersOnly) return <EmptyState>Nothing for you right now. Everyone’s tasks are one tap away.</EmptyState>;
  return <AddFirst kind="task">No tasks to do.</AddFirst>;
}

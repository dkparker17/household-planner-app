"use client";

import { useState } from "react";
import type { Dashboard, DashboardSummary } from "@/server/data";
import { itemKey } from "@/lib/calendar";
import { splitEvents, splitTasks } from "@/lib/dashboards";
import { useContents, useDashboardList } from "@/lib/use-dashboards";
import { useFresh } from "@/lib/use-fresh";
import { useLeaving } from "@/lib/use-leaving";
import { DashboardCard, ProgressBar } from "./dashboard-card";
import { EventRow } from "./event-row";
import type { OpenItem } from "./opened-item";
import { LoadProblem } from "./screen";
import { SkeletonList } from "./skeleton";
import { Switch } from "./switch";
import { TaskRow } from "./task-row";

const SCOPES = { own: "Only here", all: "Everything inside" };

type Props = {
  dashboard: Pick<Dashboard, "id">;
  today: string;
  onOpen: (item: OpenItem, from: Element | null) => void;
  onAdd: (kind: "task" | "event" | "dashboard", from: Element) => void;
  onVisit: (dashboard: DashboardSummary) => void;
};

/** Progress, tasks, events and the dashboards inside. They are the same items as everywhere else, never copies. */
export function DashboardContents({ dashboard: { id }, today, onOpen, onAdd, onVisit }: Props) {
  const [scope, setScope] = useState<keyof typeof SCOPES>("own");
  const { data: list } = useDashboardList();
  const { data, error } = useContents(id, scope === "all");
  const { finish, isLeaving, asBefore } = useLeaving();
  const [freshTasks, taskSeen] = useFresh(data?.tasks ?? NOTHING, data ? scope : "");
  const [freshEvents, eventSeen] = useFresh(data?.events ?? NOTHING, data ? scope : "");
  const [freshInside, insideSeen] = useFresh(data?.dashboards ?? NOTHING, data ? "loaded" : "");

  if (!data) return error ? <LoadProblem error={error} /> : <SkeletonList label="Loading what is in it…" />;

  const progress = list?.find((each) => each.id === id)?.progress;
  const hasInside = data.dashboards.length > 0;
  const { open, done } = splitTasks(asBefore(data.tasks));
  const { coming, past } = splitEvents(data.events, today);
  const current = new Map(data.tasks.map((task) => [task.id, task]));

  const taskRows = (tasks: typeof open) => (
    <ul className="panel overflow-hidden">
      {tasks.map(({ id }) => {
        const task = current.get(id)!;
        return (
          <TaskRow
            key={id}
            task={task}
            today={today}
            day="" // Always says the date, because this list isn't about one day.
            leaving={isLeaving(task)}
            fresh={freshTasks.includes(id)}
            onSeen={() => taskSeen(id)}
            onDone={() => finish(id)}
            onOpen={(from) => onOpen({ type: "task", id }, from)}
          />
        );
      })}
    </ul>
  );
  const eventRows = (events: typeof coming) => (
    <ul className="panel overflow-hidden">
      {events.map((event) => (
        <EventRow
          key={itemKey(event)}
          event={event}
          today={today}
          whole
          fresh={freshEvents.includes(itemKey(event))}
          onSeen={() => eventSeen(itemKey(event))}
          onOpen={(from) => onOpen({ type: "event", id: event.id }, from)}
        />
      ))}
    </ul>
  );

  return (
    <div className="grid gap-section">
      {error && <LoadProblem error={error} />}
      {progress && (
        <div className="grid gap-3">
          <ProgressBar progress={progress.own} label={hasInside ? "Here: " : ""} />
          {hasInside && <ProgressBar progress={progress.all} label="With everything inside: " />}
        </div>
      )}
      <Section title="Dashboards inside" add="Add dashboard" onAdd={(from) => onAdd("dashboard", from)}>
        {hasInside && (
          <ul className="panel overflow-hidden">
            {data.dashboards.map((each) => (
              <DashboardCard
                key={each.id}
                dashboard={each}
                inside={list?.filter((other) => other.parentId === each.id).length ?? 0}
                fresh={freshInside.includes(each.id)}
                onSeen={() => insideSeen(each.id)}
                onVisit={() => onVisit(each)}
              />
            ))}
          </ul>
        )}
      </Section>
      {hasInside && (
        <div className="flex">
          <Switch label="Which tasks and events" options={SCOPES} value={scope} onChange={setScope} />
        </div>
      )}
      <Section title="Tasks" add="Add task" onAdd={(from) => onAdd("task", from)}>
        {open.length > 0 ? taskRows(open) : done.length > 0 && <p className="text-muted">Everything is done.</p>}
        {done.length > 0 && <More title="Done" count={done.length}>{taskRows(done)}</More>}
      </Section>
      <Section title="Events" add="Add event" onAdd={(from) => onAdd("event", from)}>
        {coming.length > 0 ? eventRows(coming) : past.length > 0 && <p className="text-muted">Nothing coming up.</p>}
        {past.length > 0 && <More title="Past" count={past.length}>{eventRows(past)}</More>}
      </Section>
    </div>
  );
}
/** The same empty list each time, so it never looks like a change. */
const NOTHING: never[] = [];

type SectionProps = { title: string; add: string; onAdd: (from: Element) => void; children: React.ReactNode };

function Section({ title, add, onAdd, children }: SectionProps) {
  return (
    <section aria-label={title}>
      <div className="flex min-h-target items-center justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        <button
          type="button"
          onClick={(event) => onAdd(event.currentTarget)}
          className="min-h-target cursor-pointer text-sm font-medium text-accent underline-offset-4 hover:underline"
        >
          {add}
        </button>
      </div>
      {children}
    </section>
  );
}

function More({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <details>
      <summary className="min-h-target cursor-pointer content-center text-sm font-medium">
        {title} <span className="font-normal text-muted">{count}</span>
      </summary>
      {children}
    </details>
  );
}

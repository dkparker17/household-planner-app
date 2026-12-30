"use client";

import { useState } from "react";
import type { Dashboard, DashboardSummary } from "@/server/data";
import { itemKey } from "@/lib/calendar";
import { splitEvents } from "@/lib/dashboards";
import { useContents, useDashboardList } from "@/lib/use-dashboards";
import { useFresh } from "@/lib/use-fresh";
import { Card } from "./card";
import { DashboardCards, ProgressBar } from "./dashboard-card";
import { EventRow } from "./event-row";
import type { OpenItem } from "./opened-item";
import { LoadProblem } from "./screen";
import { SkeletonList } from "./skeleton";
import { Switch } from "./switch";
import { Folded, TaskList } from "./task-list";

const SCOPES = { own: "Only here", all: "Everything inside" };

type Props = {
  dashboard: Pick<Dashboard, "id">;
  today: string;
  /** What its text already shows, which is left out here. */
  shown: { tasks: boolean; events: boolean; dashboards: boolean };
  onOpen: (item: OpenItem, from: Element | null) => void;
  onAdd: (kind: "task" | "event" | "dashboard", from: Element) => void;
  onVisit: (dashboard: DashboardSummary) => void;
};

/** Progress, tasks, events and sub-dashboards. They are the same items as everywhere else, never copies. */
export function DashboardContents({ dashboard: { id }, today, shown, onOpen, onAdd, onVisit }: Props) {
  const [scope, setScope] = useState<keyof typeof SCOPES>("own");
  const { data: list } = useDashboardList();
  const { data, error } = useContents(id, scope === "all");
  const [freshEvents, eventSeen] = useFresh(data?.events ?? NOTHING, data ? scope : "");

  if (!data) return error ? <LoadProblem error={error} nothing /> : <SkeletonList label="Loading what is in it…" />;

  const progress = list?.find((each) => each.id === id)?.progress;
  const hasInside = data.dashboards.length > 0;
  const { coming, past } = splitEvents(data.events, today);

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
    <div className="@container grid gap-4 lg:gap-5">
      {error && <LoadProblem error={error} />}
      <div className="grid items-start gap-4 lg:gap-5 @min-[46rem]:grid-cols-[1.35fr_1fr]">
        <div className="grid min-w-0 gap-4 lg:gap-5">
          {progress && (
            <Card title="How it’s going">
              <div className="grid gap-3 pb-2">
                <ProgressBar progress={progress.own} label={hasInside ? "Here: " : ""} />
                {hasInside && <ProgressBar progress={progress.all} label="With everything inside: " />}
              </div>
            </Card>
          )}
          {hasInside && !(shown.tasks && shown.events) && (
            <div className="flex">
              <Switch label="Which tasks and events" options={SCOPES} value={scope} onChange={setScope} />
            </div>
          )}
          <Section hidden={shown.tasks} title="Tasks" add="Add task" onAdd={(from) => onAdd("task", from)}>
            <TaskList tasks={data.tasks} today={today} view={scope} onOpen={onOpen} />
          </Section>
        </div>
        <div className="grid min-w-0 gap-4 empty:hidden lg:gap-5">
          <Section hidden={shown.events} title="Events" add="Add event" onAdd={(from) => onAdd("event", from)}>
            {coming.length > 0 ? eventRows(coming) : past.length > 0 && <p className="pb-2 text-muted">Nothing coming up.</p>}
            {past.length > 0 && <Folded title="Past" count={past.length}>{eventRows(past)}</Folded>}
          </Section>
          <Section hidden={shown.dashboards} title="Sub-dashboards" add="Add sub-dashboard" onAdd={(from) => onAdd("dashboard", from)}>
            {hasInside && <DashboardCards dashboards={data.dashboards} list={list ?? NOTHING} onVisit={onVisit} />}
          </Section>
        </div>
      </div>
    </div>
  );
}

/** The same empty list each time, so it never looks like a change. */
const NOTHING: never[] = [];

type SectionProps = { hidden: boolean; title: string; add: string; onAdd: (from: Element) => void; children: React.ReactNode };

function Section({ hidden, title, add, onAdd, children }: SectionProps) {
  if (hidden) return null;
  return (
    <Card
      title={title}
      action={
        <button
          type="button"
          onClick={(event) => onAdd(event.currentTarget)}
          className="min-h-target cursor-pointer text-sm font-medium whitespace-nowrap underline-offset-4 hover:underline"
        >
          {add}
        </button>
      }
    >
      {children}
    </Card>
  );
}

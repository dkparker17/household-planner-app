"use client";

import { useState } from "react";
import { formatMonth, onDay, startOfMonth, type Entry } from "@/lib/calendar";
import { addDays, formatDay } from "@/lib/dates";
import type { Days } from "@/server/data";
import { Button } from "./button";
import { EventRow } from "./event-row";
import type { EntryActions } from "./month-view";
import { EmptyState } from "./screen";
import { SkeletonList } from "./skeleton";
import { TaskRow } from "./task-row";

type ListProps = EntryActions & { entries: Entry[]; day: string; today: string };

/** One day's events and tasks, in full rows. */
export function DayList({ entries, day, today, fresh, onSeen, onOpen }: ListProps) {
  return (
    <ul className="panel overflow-hidden">
      {entries.map((entry) => {
        const props = {
          today,
          fresh: fresh.includes(entry.key),
          onSeen: () => onSeen(entry.key),
          onOpen: (from: Element | null) => onOpen(entry, from),
        };
        return entry.kind === "event" ? (
          <EventRow key={entry.key} event={entry.event} {...props} />
        ) : (
          // Finished tasks stay here, crossed out, so nothing folds away.
          <TaskRow key={entry.key} task={entry.task} day={day} leaving={false} onDone={() => {}} {...props} />
        );
      })}
    </ul>
  );
}

type Props = EntryActions & {
  days: Days;
  /** "month" or "week", for the button that shows earlier days. */
  unit: string;
  filtered: boolean;
  today: string;
  entries: Entry[];
  loading: boolean;
};

/** Day by day, leaving out empty days. The current month or week starts from today. */
export function Agenda({ days: { from, to }, unit, filtered, today, entries, loading, ...actions }: Props) {
  const [earlier, setEarlier] = useState(false);
  const current = from <= today && today <= to;

  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    if (onDay(entries, day).length > 0 || day === today) days.push(day);
  }
  const past = current ? days.filter((day) => day < today) : [];
  const shown = earlier ? days : days.slice(past.length);

  if (loading) return <SkeletonList label="Loading your calendar…" />;
  if (shown.length === 0) return <EmptyState>{filtered ? "Nothing matches these filters." : "Nothing planned here yet."}</EmptyState>;
  return (
    <div className="arrive grid gap-section">
      {past.length > 0 && !earlier && <Button onClick={() => setEarlier(true)}>Show earlier this {unit}</Button>}
      {shown.map((day, index) => {
        const list = onDay(entries, day);
        const newMonth = day.slice(0, 7) !== (shown[index - 1] ?? from).slice(0, 7);
        return (
          <section key={day} aria-label={formatDay(day, today)}>
            {newMonth && <h3 className="mb-4 text-lg font-semibold">{formatMonth(startOfMonth(day), today)}</h3>}
            <h3 className={`mb-2 font-semibold ${day === today ? "text-accent" : ""}`}>
              {day === today ? `Today, ${formatDay(day, today)}` : formatDay(day, today)}
            </h3>
            {list.length > 0 ? (
              <DayList entries={list} day={day} today={today} {...actions} />
            ) : (
              <p className="text-muted">{filtered ? "Nothing today matches these filters." : "Nothing planned today."}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

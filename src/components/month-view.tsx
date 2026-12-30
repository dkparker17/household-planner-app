"use client";

import { eventTime, everyText, momentOf, monthWeeks, onDay, placeWeek, shortTime, type Entry, type Placed } from "@/lib/calendar";
import { formatClock, formatDay } from "@/lib/dates";
import { useGoing } from "@/lib/going";
import type { Member } from "@/server/data";
import { Avatar, assigneeName } from "./avatar";
import { Icon } from "./icon";
import { Pulse } from "./item-details";
import { useMembers } from "./planner-provider";

const LANES = 3; // Also the number of rows in the grid below, between the dates and "more".

export type EntryActions = {
  fresh: string[];
  onSeen: (key: string) => void;
  onOpen: (entry: Entry, from: Element | null) => void;
};
type Props = EntryActions & {
  month: string;
  today: string;
  entries: Entry[];
  loading: boolean;
  onDay: (day: string, from: Element) => void;
};

export function MonthView({ month, today, entries, loading, onDay: openDay, ...actions }: Props) {
  const weeks = monthWeeks(month);
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
  return (
    <div>
      <div aria-hidden="true" className="grid grid-cols-7 pb-2 text-sm text-muted">
        {weeks[0].map((day) => (
          <span key={day} className="px-2">
            {weekday.format(new Date(`${day}T00:00:00Z`))}
          </span>
        ))}
      </div>
      <ol className="panel overflow-hidden">
        {weeks.map((week) => {
          const { placed, hidden } = placeWeek(entries, week, LANES);
          return (
            <li key={week[0]} className="relative border-line not-last:border-b">
              {/* Each day is one button behind its items, so any empty part of it opens the day. */}
              <div className="absolute inset-0 grid grid-cols-7">
                {week.map((day) => {
                  const count = onDay(entries, day).length;
                  const outside = day.slice(0, 7) !== month.slice(0, 7);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-current={day === today ? "date" : undefined}
                      aria-label={`${formatDay(day, today)}, ${count === 1 ? "1 item" : `${count || "no"} items`}`}
                      onClick={(event) => openDay(day, event.currentTarget)}
                      className={`flex cursor-pointer items-start border-line p-1 text-sm -outline-offset-2 not-last:border-r hover:bg-soft ${outside ? "bg-canvas text-muted" : ""}`}
                    >
                      <span
                        className={`grid size-7 place-items-center rounded-pill ${day === today ? "bg-action font-semibold text-on-action" : ""}`}
                      >
                        {Number(day.slice(8))}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="pointer-events-none relative grid grid-cols-7 grid-rows-[2.25rem_repeat(3,1.5rem)_1.5rem] gap-y-0.5 pb-1">
                {placed.map((place) => (
                  <LaneItem key={place.entry.key} {...place} week={week} today={today} {...actions} />
                ))}
                {hidden.map(
                  (count, column) =>
                    count > 0 && (
                      <span
                        key={column}
                        aria-hidden="true"
                        style={{ gridColumn: column + 1, gridRow: LANES + 2 }}
                        className="truncate px-2 text-xs leading-6 text-muted"
                      >
                        {count} more
                      </span>
                    ),
                )}
                {loading &&
                  week.map((day, column) => (
                    <span
                      key={day}
                      aria-hidden="true"
                      style={{ gridColumn: column + 1, gridRow: 2 }}
                      className="skeleton mx-2 my-1"
                    />
                  ))}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Says everything about an item, because the small boxes in a grid leave most of it out. */
export function describeEntry(entry: Entry, today: string, members: Member[]): string {
  const item = entry.kind === "event" ? entry.event : entry.task;
  const to = entry.kind === "event" ? entry.event.person : entry.task.assigneeId;
  const kind = entry.kind === "event" ? eventTime(entry.event, today) : entry.task.completedAt ? "finished task" : "task";
  const time = entry.kind === "task" && entry.task.dueTime && formatClock(entry.task.dueTime);
  const repeats = item.repeats && !("completedAt" in item && item.completedAt) && everyText(item.repeats).toLowerCase();
  return [item.title, kind, time, repeats, to && `for ${assigneeName(to, members)}`, item.visibility].filter(Boolean).join(", ");
}

type ItemProps = Placed & EntryActions & { week: string[]; today: string };

/** One item in a week's lanes. The first row is the dates. */
export function LaneItem({ entry, column, span, lane, week, today, fresh, onSeen, onOpen }: ItemProps) {
  const { members, assigned } = useMembers();
  const item = entry.kind === "event" ? entry.event : entry.task;
  const to = entry.kind === "event" ? entry.event.person : entry.task.assigneeId;
  const going = useGoing(item);
  const done = entry.kind === "task" && entry.task.completedAt !== null;
  const starts = momentOf(entry);
  // A bar for whole days, and plain text for a time or a task.
  const bar = entry.kind === "event" && (!starts || entry.first !== entry.last);
  const ends = `${entry.first < week[0] ? "rounded-l-none ml-0" : "ml-1"} ${entry.last > week[6] ? "rounded-r-none mr-0" : "mr-1"}`;
  return (
    <button
      type="button"
      inert={going}
      aria-label={describeEntry(entry, today, members)}
      title={item.title}
      onClick={(event) => onOpen(entry, event.currentTarget)}
      style={{ gridColumn: `${column + 1} / span ${span}`, gridRow: lane + 2 }}
      className={`pointer-events-auto relative isolate flex min-w-0 cursor-pointer items-center gap-1 rounded-control px-1.5 text-left text-xs hover:bg-soft ${ends} ${bar ? "bg-soft font-medium hover:underline" : ""} ${done ? "text-muted" : ""} ${going ? "vanish" : ""}`}
    >
      {fresh.includes(entry.key) && <Pulse key={item.version} onSeen={() => onSeen(entry.key)} />}
      {entry.kind === "task" && <Icon name={done ? "check" : "circle"} className="size-3.5" />}
      {item.visibility === "private" && <Icon name="private" className="size-3.5" />}
      {starts && <span className="hidden shrink-0 text-muted @min-[45rem]:inline">{shortTime(starts)}</span>}
      <span className={`min-w-0 flex-1 truncate ${done ? "line-through" : ""}`}>{item.title}</span>
      <span className="hidden shrink-0 -space-x-1.5 @min-[62rem]:flex">
        {assigned(to).map((person) => (
          <Avatar key={person.id} member={person} size="small" />
        ))}
      </span>
    </button>
  );
}

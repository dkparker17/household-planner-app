"use client";

import { useLayoutEffect, useRef } from "react";
import { inHours, momentOf, placeHours, placeWeek, shortTime, type Block, type Entry } from "@/lib/calendar";
import { formatDay } from "@/lib/dates";
import { useGoing } from "@/lib/going";
import { Avatar } from "./avatar";
import { Icon } from "./icon";
import { Pulse } from "./item-details";
import { describeEntry, LaneItem, type EntryActions } from "./month-view";
import { useMembers } from "./planner-provider";

const LANES = 4; // Above the hours, before "more".
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const OPENS_AT = 7;

type Props = EntryActions & {
  week: string[];
  today: string;
  entries: Entry[];
  loading: boolean;
  onDay: (day: string, from: Element) => void;
  onHour: (day: string, hour: number | undefined, from: Element) => void;
};

export function WeekView({ week, today, entries, loading, onDay, onHour, ...actions }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const { placed, hidden } = placeWeek(entries.filter((entry) => !inHours(entry)), week, LANES);
  const moreRow = Math.max(-1, ...placed.map((place) => place.lane)) + 3;
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
  const hourName = new Intl.DateTimeFormat(undefined, { hour: "numeric", timeZone: "UTC" });

  // It may be hidden at first, in a small window, so this waits until it has a size.
  useLayoutEffect(() => {
    const element = scroller.current!;
    const watcher = new ResizeObserver(() => {
      const hours = element.querySelector<HTMLElement>("[data-hours]")!;
      if (hours.offsetHeight === 0) return;
      element.scrollTop = (hours.offsetHeight / 24) * OPENS_AT - 12; // Room for the top half of the hour's name.
      watcher.disconnect();
    });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);

  return (
    <div
      ref={scroller}
      role="region"
      aria-label="Week"
      tabIndex={0}
      // Without the last class, the browser scrolls on when the rows at the top fill up.
      className="panel h-[calc(100svh-17rem)] min-h-96 overflow-y-auto [overflow-anchor:none]"
    >
      {/* Inside the scrolling part, so a scrollbar can't push the days out of line with their hours. */}
      <div className="sticky top-0 z-2 grid grid-cols-[3.75rem_minmax(0,1fr)] border-b border-line bg-surface">
        <span />
        <div className="grid auto-rows-[1.5rem] grid-cols-7 grid-rows-[3.75rem] gap-y-0.5 pb-1">
          {week.map((day, column) => (
            <button
              key={day}
              type="button"
              aria-current={day === today ? "date" : undefined}
              aria-label={`Open ${formatDay(day, today)}`}
              onClick={(event) => onDay(day, event.currentTarget)}
              style={{ gridColumn: column + 1, gridRow: 1 }}
              className="grid cursor-pointer content-center justify-items-center gap-0.5 text-sm text-muted -outline-offset-2 hover:bg-soft"
            >
              {weekday.format(new Date(`${day}T00:00:00Z`))}
              <span
                className={`grid size-7 place-items-center rounded-pill ${day === today ? "bg-action font-semibold text-on-action" : "text-ink"}`}
              >
                {Number(day.slice(8))}
              </span>
            </button>
          ))}
          {placed.map((place) => (
            <LaneItem key={place.entry.key} {...place} week={week} today={today} {...actions} />
          ))}
          {hidden.map(
            (count, column) =>
              count > 0 && (
                <button
                  key={column}
                  type="button"
                  aria-label={`${count} more on ${formatDay(week[column], today)}`}
                  onClick={(event) => onDay(week[column], event.currentTarget)}
                  style={{ gridColumn: column + 1, gridRow: moreRow }}
                  className="cursor-pointer truncate px-2 text-left text-xs text-muted hover:underline"
                >
                  {count} more
                </button>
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
      </div>
      <div data-hours className="grid h-288 grid-cols-[3.75rem_minmax(0,1fr)]">
        <div aria-hidden="true" className="grid grid-rows-24 text-right text-xs text-muted">
          {HOURS.map((hour) => (
            <span key={hour} className="pr-2">
              {/* Centered on its line. Midnight has no line above it. */}
              {hour > 0 && (
                <span className="block -translate-y-1/2 whitespace-nowrap">
                  {hourName.format(new Date(Date.UTC(2000, 0, 1, hour)))}
                </span>
              )}
            </span>
          ))}
        </div>
        <div className="relative grid grid-cols-7">
          <div aria-hidden="true" className="absolute inset-0 grid grid-rows-24">
            {HOURS.map((hour) => (
              <span key={hour} className="border-line not-first:border-t" />
            ))}
          </div>
          {week.map((day) => (
            <div key={day} className={`relative border-l border-line ${day === today ? "bg-soft/40" : ""}`}>
              <button
                type="button"
                aria-label={`Add an event on ${formatDay(day, today)}`}
                onClick={(event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  // A keyboard press has no position, so it gets the usual time instead.
                  const hour = event.detail === 0 ? undefined : Math.floor(((event.clientY - box.top) / box.height) * 24);
                  onHour(day, hour, event.currentTarget);
                }}
                className="absolute inset-0 cursor-pointer -outline-offset-2"
              />
              {placeHours(entries, day).map((block) => (
                <HourItem key={block.entry.key} {...block} today={today} {...actions} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const percent = (part: number, whole: number) => `${(part / whole) * 100}%`;

type ItemProps = Block & EntryActions & { today: string };

function HourItem({ entry, top, height, column, columns, today, fresh, onSeen, onOpen }: ItemProps) {
  const { members, assigned } = useMembers();
  const item = entry.kind === "event" ? entry.event : entry.task;
  const to = entry.kind === "event" ? entry.event.person : entry.task.assigneeId;
  const going = useGoing(item);
  const done = entry.kind === "task" && entry.task.completedAt !== null;
  const alone = columns === 1;
  return (
    <button
      type="button"
      inert={going}
      aria-label={describeEntry(entry, today, members)}
      title={item.title}
      onClick={(press) => onOpen(entry, press.currentTarget)}
      style={{
        top: percent(top, 1440),
        height: percent(height, 1440),
        left: percent(column, columns),
        width: percent(1, columns),
      }}
      // The border in the panel's color keeps neighbors apart.
      className={`absolute isolate flex cursor-pointer flex-col overflow-hidden rounded-control border border-surface bg-soft px-1 text-left text-xs hover:underline ${done ? "text-muted" : ""} ${going ? "vanish" : ""}`}
    >
      {fresh.includes(entry.key) && <Pulse key={item.version} onSeen={() => onSeen(entry.key)} />}
      <span className="flex w-full min-w-0 items-center gap-1 leading-5.5 font-medium">
        {entry.kind === "task" && <Icon name={done ? "check" : "circle"} className="size-3.5" />}
        {item.visibility === "private" && <Icon name="private" className="size-3.5" />}
        <span className={height >= (alone ? 90 : 60) ? "line-clamp-2 wrap-anywhere" : `truncate ${done ? "line-through" : ""}`}>{item.title}</span>
      </span>
      {/* Side by side, the name needs the space more, and the position already shows the time. */}
      {alone && height >= 60 && (
        <span className="w-full truncate text-muted">{shortTime(momentOf(entry)!)}</span>
      )}
      {height >= 90 && (
        <span className="mt-1 flex -space-x-1.5">
          {assigned(to).map((person) => (
            <Avatar key={person.id} member={person} size="small" />
          ))}
        </span>
      )}
    </button>
  );
}

"use client";

import { useMemo, useState } from "react";
import type { TaskSummary } from "@/server/data";
import { useToday } from "@/lib/browser-state";
import { addMonths, datedTasks, daysToLoad, formatMonth, onDay, startOfMonth, toEntries, type Entry } from "@/lib/calendar";
import { formatDay } from "@/lib/dates";
import { useCalendar, useCalendarAhead } from "@/lib/use-events";
import { useFresh } from "@/lib/use-fresh";
import { useTaskList } from "@/lib/use-tasks";
import { Agenda, DayList } from "./agenda";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { EventEditor } from "./event-editor";
import { Icon } from "./icon";
import { MonthView } from "./month-view";
import { AddDialog } from "./quick-add";
import { LoadProblem } from "./screen";
import { SkeletonList } from "./skeleton";
import { Slide } from "./slide";
import { TaskEditor } from "./task-editor";

/** `data-wide` lets the page use the full width. The month needs it. */
export function Calendar({ initialTasks }: { initialTasks: TaskSummary[] }) {
  const today = useToday();
  return (
    <div data-wide>
      {/* The server doesn't know this device's date, so it can't draw the month. */}
      {today ? (
        <CalendarView today={today} initialTasks={initialTasks} />
      ) : (
        <SkeletonList label="Loading your calendar…" />
      )}
    </div>
  );
}

const NO_EVENTS: never[] = [];

function CalendarView({ today, initialTasks }: { today: string; initialTasks: TaskSummary[] }) {
  const [chosen, setChosen] = useState<string | null>(null); // Null follows today into a new month.
  const thisMonth = startOfMonth(today);
  const month = chosen ?? thisMonth;
  const load = (by: number) => daysToLoad(addMonths(month, by), today);

  const tasks = useTaskList(initialTasks);
  const calendar = useCalendar(load(0));
  useCalendarAhead([load(1), load(-1)]);
  const events = calendar.data?.events ?? NO_EVENTS;
  const finished = calendar.data?.finished ?? NO_EVENTS;
  const entries = useMemo(
    () => toEntries(events, datedTasks(tasks.data, finished)),
    [events, tasks.data, finished],
  );

  // Items from another month are not new, only newly shown.
  const loaded = calendar.data && !calendar.isPlaceholderData;
  const [freshEvents, eventSeen] = useFresh(events, loaded ? month : "");
  const [freshTasks, taskSeen] = useFresh(tasks.data);

  // What was pressed to open each dialog, so it can grow out of it.
  const [openDay, setOpenDay] = useState<{ day: string; from: Element } | null>(null);
  const [opened, setOpened] = useState<{ entry: Entry; from: Element | null } | null>(null);
  const [adding, setAdding] = useState<{ day: string | null; from: Element } | null>(null);

  const actions = {
    fresh: [...freshEvents, ...freshTasks],
    onSeen: (id: string) => {
      eventSeen(id);
      taskSeen(id);
    },
    onOpen: (entry: Entry, from: Element | null) => setOpened({ entry, from }),
  };
  const view = { month, today, entries, loading: calendar.isPending, ...actions };
  const error = calendar.error ?? tasks.error;
  const inDay = openDay ? onDay(entries, openDay.day) : [];

  return (
    <div className="@container">
      <div className="mb-section flex flex-wrap items-center gap-2">
        <h2 aria-live="polite" className="mr-auto text-lg font-semibold">
          {formatMonth(month, today)}
        </h2>
        <Button disabled={month === thisMonth} onClick={() => setChosen(null)}>
          Today
        </Button>
        <Button aria-label="Previous month" look="icon" onClick={() => setChosen(addMonths(month, -1))}>
          <Icon name="back" className="size-5" />
        </Button>
        <Button aria-label="Next month" look="icon" onClick={() => setChosen(addMonths(month, 1))}>
          <Icon name="forward" className="size-5" />
        </Button>
        {/* On a phone, the round Add button does this. */}
        <Button
          look="primary"
          className="hidden lg:block"
          onClick={(event) => setAdding({ day: month === thisMonth ? null : month, from: event.currentTarget })}
        >
          Add
        </Button>
      </div>
      {error && <LoadProblem error={error} />}
      <Slide at={Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7))} fresh>
        {/* The space decides, not the device: a small computer window gets the agenda too. */}
        <div className="hidden @min-[40rem]:block">
          <MonthView {...view} onDay={(day, from) => setOpenDay({ day, from })} />
        </div>
        <div className="@min-[40rem]:hidden">
          <Agenda {...view} />
        </div>
      </Slide>

      {openDay && (
        <Dialog label={formatDay(openDay.day, today)} from={openDay.from} onClose={() => setOpenDay(null)}>
          <div className="grid gap-4">
            <h2 className="text-lg font-semibold">{formatDay(openDay.day, today)}</h2>
            {inDay.length > 0 ? (
              <DayList entries={inDay} day={openDay.day} today={today} {...actions} />
            ) : (
              <p className="text-muted">Nothing on this day.</p>
            )}
            <div className="flex flex-wrap justify-end gap-3">
              <Button onClick={() => setOpenDay(null)}>Close</Button>
              <Button look="primary" onClick={(event) => setAdding({ day: openDay.day, from: event.currentTarget })}>
                Add to this day
              </Button>
            </div>
          </div>
        </Dialog>
      )}
      {opened?.entry.kind === "event" && (
        <EventEditor key={opened.entry.id} id={opened.entry.id} from={opened.from} today={today} onClose={() => setOpened(null)} />
      )}
      {opened?.entry.kind === "task" && (
        <TaskEditor key={opened.entry.id} id={opened.entry.id} from={opened.from} today={today} onClose={() => setOpened(null)} />
      )}
      {adding && <AddDialog initialKind="event" {...adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

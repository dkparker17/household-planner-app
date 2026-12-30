"use client";

import { useMemo, useState } from "react";
import type { TaskSummary } from "@/server/data";
import { useCalendarFilter, useCalendarView, useToday } from "@/lib/browser-state";
import {
  datedTasks,
  matching,
  movePeriod,
  onDay,
  periodOf,
  toEntries,
  weekOf,
  type CalendarView as View,
  type Entry,
} from "@/lib/calendar";
import { formatDay } from "@/lib/dates";
import { knownTags } from "@/lib/draft";
import { useCalendar, useCalendarAhead } from "@/lib/use-events";
import { useFresh } from "@/lib/use-fresh";
import { useTags } from "@/lib/use-tags";
import { useTaskList } from "@/lib/use-tasks";
import { Agenda, DayList } from "./agenda";
import { assigneeName } from "./avatar";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { EventEditor } from "./event-editor";
import { Icon } from "./icon";
import { MonthView } from "./month-view";
import { useMembers } from "./planner-provider";
import { AddDialog } from "./quick-add";
import { LoadProblem } from "./screen";
import { SkeletonList } from "./skeleton";
import { Slide } from "./slide";
import { Switch } from "./switch";
import { TagFilter } from "./tag-filter";
import { TaskEditor } from "./task-editor";
import { WeekView } from "./week-view";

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

/** Later periods come in from the right, and so does the week, whose button is on the right. */
const slideTo = (view: View, start: string) => Date.parse(start) / 86_400_000 + (view === "week" ? 1_000_000 : 0);

const VIEWS = { month: "Month", week: "Week" };
const EVERYONE = "everyone";

function CalendarView({ today, initialTasks }: { today: string; initialTasks: TaskSummary[] }) {
  const { members } = useMembers();
  const [view, setView] = useCalendarView();
  const [chosen, setChosen] = useState<string | null>(null); // Null follows today into a new month.
  const near = (by: number) => periodOf(view, movePeriod(view, chosen ?? today, by), today);
  const period = near(0);
  const { start } = period;
  const current = start === periodOf(view, today, today).start;
  const move = (by: number) => {
    const day = movePeriod(view, chosen ?? today, by);
    setChosen(periodOf(view, day, today).start === periodOf(view, today, today).start ? null : day);
  };

  const tasks = useTaskList(initialTasks);
  const calendar = useCalendar(period.load);
  const otherView = periodOf(view === "month" ? "week" : "month", chosen ?? today, today);
  useCalendarAhead([near(1).load, near(-1).load, otherView.load]);
  const events = calendar.data?.events ?? NO_EVENTS;
  const finished = calendar.data?.finished ?? NO_EVENTS;
  const all = useMemo(
    () => toEntries(events, datedTasks(tasks.data, finished)),
    [events, tasks.data, finished],
  );

  // Someone who left, or a deleted tag, must not keep hiding things.
  const tags = useTags();
  const [saved, setFilter] = useCalendarFilter();
  const filter = {
    person: members.some((member) => member.id === saved.person) ? saved.person : null,
    tagIds: knownTags(saved.tagIds, tags),
  };
  const filtered = filter.person !== null || filter.tagIds.length > 0;
  const entries = matching(all, filter);
  const people = {
    [EVERYONE]: "Everyone",
    ...Object.fromEntries(members.map((member) => [member.id, assigneeName(member.id, members)])),
  };

  // Items from another month or week are not new, only newly shown.
  const loaded = calendar.data && !calendar.isPlaceholderData;
  const [freshEvents, eventSeen] = useFresh(events, loaded ? view + start : "");
  const [freshTasks, taskSeen] = useFresh(tasks.data);

  // What was pressed to open each dialog, so it can grow out of it.
  const [openDay, setOpenDay] = useState<{ day: string; from: Element } | null>(null);
  const [opened, setOpened] = useState<{ entry: Entry; from: Element | null } | null>(null);
  const [adding, setAdding] = useState<{ day: string | null; hour?: number; from: Element } | null>(null);

  const actions = {
    fresh: [...freshEvents, ...freshTasks],
    onSeen: (id: string) => {
      eventSeen(id);
      taskSeen(id);
    },
    onOpen: (entry: Entry, from: Element | null) => setOpened({ entry, from }),
  };
  const shared = { today, entries, loading: calendar.isPending, ...actions };
  const showDay = (day: string, from: Element) => setOpenDay({ day, from });
  const error = calendar.error ?? tasks.error;
  const inDay = openDay ? onDay(entries, openDay.day) : [];

  return (
    <div className="@container">
      <div className="mb-section flex flex-wrap items-center gap-2">
        <h2 aria-live="polite" className="mr-auto text-lg font-semibold">
          {period.title}
        </h2>
        {/* Without room for a grid there is only the agenda. Week still needs a way back to Month there. */}
        <div className={view === "month" ? "hidden @min-[40rem]:block" : ""}>
          <Switch label="Calendar view" options={VIEWS} value={view} onChange={setView} />
        </div>
        <div className="flex gap-2">
          <Button disabled={current} onClick={() => setChosen(null)}>
            Today
          </Button>
          <Button aria-label={`Previous ${view}`} look="icon" onClick={() => move(-1)}>
            <Icon name="back" className="size-5" />
          </Button>
          <Button aria-label={`Next ${view}`} look="icon" onClick={() => move(1)}>
            <Icon name="forward" className="size-5" />
          </Button>
        </div>
        {/* On a phone, the round Add button does this. */}
        <Button
          look="primary"
          className="hidden lg:block"
          onClick={(event) => setAdding({ day: current ? null : start, from: event.currentTarget })}
        >
          Add
        </Button>
      </div>
      <div className="flex flex-wrap gap-x-4">
        {members.length > 1 && (
          <div className="mb-section flex">
            <Switch
              label="Whose items"
              options={people}
              value={filter.person ?? EVERYONE}
              onChange={(person) => setFilter({ ...filter, person: person === EVERYONE ? null : person })}
            />
          </div>
        )}
        {tags.length > 0 && (
          <TagFilter tags={tags} chosen={filter.tagIds} onChange={(tagIds) => setFilter({ ...filter, tagIds })} />
        )}
      </div>
      {error && <LoadProblem error={error} />}
      <Slide at={slideTo(view, start)} fresh>
        {/* The space decides, not the device: a small computer window gets the agenda too. */}
        <div className="hidden @min-[40rem]:block">
          {view === "month" ? (
            <MonthView month={start} {...shared} onDay={showDay} />
          ) : (
            <WeekView
              week={weekOf(start)}
              {...shared}
              onDay={showDay}
              onHour={(day, hour, from) => setAdding({ day, hour, from })}
            />
          )}
        </div>
        <div className="@min-[40rem]:hidden">
          <Agenda days={period.agenda} unit={view} filtered={filtered} {...shared} />
        </div>
      </Slide>

      {openDay && (
        <Dialog label={formatDay(openDay.day, today)} from={openDay.from} onClose={() => setOpenDay(null)}>
          <div className="grid gap-4">
            <h2 className="text-lg font-semibold">{formatDay(openDay.day, today)}</h2>
            {inDay.length > 0 ? (
              <DayList entries={inDay} day={openDay.day} today={today} {...actions} />
            ) : (
              <p className="text-muted">{filtered ? "Nothing on this day matches your filters." : "Nothing on this day."}</p>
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

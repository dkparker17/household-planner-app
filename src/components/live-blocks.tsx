"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { datedTasks, matching, movePeriod, periodOf, toEntries, type Entry } from "@/lib/calendar";
import { tasksFor, withInside } from "@/lib/dashboards";
import { LIVE_NAMES, settingsOf, showsAll, type LiveKind, type LiveType, type Settings } from "@/lib/live-blocks";
import { useContents, useDashboardList } from "@/lib/use-dashboards";
import { useCalendar } from "@/lib/use-events";
import { useFresh } from "@/lib/use-fresh";
import { useLinks } from "@/lib/use-links";
import { useTags } from "@/lib/use-tags";
import { useTaskList } from "@/lib/use-tasks";
import type { TaskSummary } from "@/server/data";
import { Agenda } from "./agenda";
import { assigneeName } from "./avatar";
import { Button } from "./button";
import { DayDialog, MovePeriod, type OpenDay } from "./calendar-parts";
import { DashboardCards } from "./dashboard-card";
import { Choice } from "./links-field";
import { useLivePage, type LivePage } from "./live-page";
import { placesIn, type Place } from "./live-specs";
import { MonthView } from "./month-view";
import type { Editor } from "./page-editor";
import { useMembers } from "./planner-provider";
import { Contain } from "./reload";
import { LoadProblem } from "./screen";
import { SkeletonList } from "./skeleton";
import { Field } from "./task-fields";
import { TaskList } from "./task-list";

/** Fills the places the editor made for its live blocks. */
export function LiveBlocks({ editor }: { editor: Editor }) {
  const places = placesIn(editor);
  const shown = useSyncExternalStore(places.subscribe, places.all, places.all);
  return shown.map((place) =>
    createPortal(
      <Contain>
        <LiveBlock editor={editor} place={place} />
      </Contain>,
      place.at,
      place.id,
    ),
  );
}

const FROM = { here: "This dashboard", inside: "This and everything inside", everywhere: "The whole planner" };
const DATES = { any: "Any date", today: "Today", week: "Next 7 days", month: "Next 30 days" };
const VIEWS = { month: "Month", week: "Week" };
const LINKED = { any: "Everything", task: "Tasks", event: "Events", note: "Notes", dashboard: "Dashboards" };

const ADDS: Partial<Record<LiveType, "task" | "event" | "dashboard">> = {
  taskList: "task",
  calendar: "event",
  subDashboards: "dashboard",
};

function LiveBlock({ editor, place: { id, type, props } }: { editor: Editor; place: Place }) {
  const page = useLivePage();
  const [changing, setChanging] = useState(false);
  const { members } = useMembers();
  const tags = useTags();
  const block = { type, props: settingsOf(type, props) } as LiveKind;
  const name = LIVE_NAMES[type];
  const adds = ADDS[type];

  const filters = "tag" in block.props ? block.props : null;
  const tag = filters && tags.find((each) => each.id === filters.tag);
  const lost = [
    ...(filters?.tag && !tag ? ["tag"] : []),
    ...(filters?.person && !members.some((member) => member.id === filters.person) ? ["person"] : []),
  ];
  const who = assigneeName(filters?.person ?? null, members);
  const about = [
    filters && filters.from !== "here" && FROM[filters.from],
    block.type === "taskList" && block.props.dates !== "any" && DATES[block.props.dates],
    block.type === "linkedItems" && block.props.kind !== "any" && LINKED[block.props.kind],
    tag?.name,
    filters?.person && !lost.includes("person") && `For ${who === "Me" ? "me" : who}`,
  ].filter(Boolean);

  return (
    <section aria-label={name} className="grid gap-3 rounded-control border border-line p-3">
      <div className="flex flex-wrap items-center gap-x-3">
        <div className="mr-auto min-w-0">
          <h3 className="font-semibold">{name}</h3>
          {about.length > 0 && <p className="text-sm text-muted wrap-anywhere">{about.join(" · ")}</p>}
        </div>
        <div className="flex gap-4">
          {page && adds && lost.length === 0 && showsAll(block) && (
            <TextButton onClick={(event) => page.onAdd(adds, event.currentTarget)}>Add {adds === "dashboard" ? "sub-dashboard" : adds}</TextButton>
          )}
          <TextButton aria-expanded={changing} aria-label={`Change this block: ${name}`} onClick={() => setChanging(!changing)}>
            {changing ? "Close" : "Change"}
          </TextButton>
        </div>
      </div>
      {changing && <Change editor={editor} id={id} block={block} onDone={() => setChanging(false)} />}
      {!page ? (
        <Problem>This only works in a dashboard’s text. You can remove it here.</Problem>
      ) : lost.length > 0 ? (
        <Problem>
          {lost.length === 2
            ? "The tag and person this was for no longer exist."
            : `The ${lost[0]} this was for no longer exists.`}{" "}
          Press Change to choose again.
        </Problem>
      ) : (
        <Shown block={block} page={page} />
      )}
    </section>
  );
}

function Shown({ block, page }: { block: LiveKind; page: LivePage }) {
  switch (block.type) {
    case "taskList":
      return block.props.from === "everywhere" ? (
        <AllTasks settings={block.props} page={page} />
      ) : (
        <DashboardTasks settings={block.props} page={page} />
      );
    case "calendar":
      return <LiveCalendar settings={block.props} page={page} />;
    case "linkedItems":
      return <Linked settings={block.props} page={page} />;
    case "subDashboards":
      return <Inside page={page} />;
  }
}

const Problem = ({ children }: { children: React.ReactNode }) => (
  <p role="alert" className="rounded-control bg-danger-soft p-3 text-sm text-danger">
    {children}
  </p>
);

const TextButton = ({ children, ...props }: React.ComponentProps<"button">) => (
  <button
    type="button"
    className="min-h-target cursor-pointer text-sm font-medium text-action underline-offset-4 hover:underline"
    {...props}
  >
    {children}
  </button>
);

type ChangeProps = { editor: Editor; id: string; block: LiveKind; onDone: () => void };

/** The settings, which are part of the text and are saved with it, and where the block goes. */
function Change({ editor, id, block, onDone }: ChangeProps) {
  const { members } = useMembers();
  const tags = useTags();
  const { props } = block;
  const set = (changes: object) => editor.updateBlock(id, { props: changes } as never);

  /** Otherwise there is no place to type before the first block, or between two of them. */
  function addTextAbove() {
    const [line] = editor.insertBlocks([{ type: "paragraph" }], id, "before");
    editor.setTextCursorPosition(line.id);
    editor.focus();
    onDone();
  }
  return (
    <div className="unfold grid gap-3 rounded-control bg-canvas p-3">
      {Object.keys(props).length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {"from" in props && <Pick label="Show" options={FROM} value={props.from} onChange={(from) => set({ from })} />}
          {"kind" in props && <Pick label="Show" options={LINKED} value={props.kind} onChange={(kind) => set({ kind })} />}
          {"dates" in props && <Pick label="Due" options={DATES} value={props.dates} onChange={(dates) => set({ dates })} />}
          {"view" in props && <Pick label="View" options={VIEWS} value={props.view} onChange={(view) => set({ view })} />}
          {"tag" in props && (
            <Pick label="Tag" options={{ "": "Any tag", ...named(tags) }} value={props.tag} onChange={(tag) => set({ tag })} />
          )}
          {"person" in props && (
            <Pick
              label="For"
              options={{ "": "Everyone", ...Object.fromEntries(members.map(({ id }) => [id, assigneeName(id, members)])) }}
              value={props.person}
              onChange={(person) => set({ person })}
            />
          )}
        </div>
      )}
      {"byDay" in props && (
        <label className="flex min-h-target w-fit cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-action"
            checked={props.byDay}
            onChange={(event) => set({ byDay: event.target.checked })}
          />
          Group by day
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={addTextAbove}>Add text above</Button>
        <Button onClick={() => editor.moveBlocksUp(id)}>Move up</Button>
        <Button onClick={() => editor.moveBlocksDown(id)}>Move down</Button>
        <Button look="danger" onClick={() => editor.removeBlocks([id])}>
          Remove
        </Button>
        <Button className="ml-auto" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

const named = (list: { id: string; name: string }[]) => Object.fromEntries(list.map(({ id, name }) => [id, name]));

type PickProps<Value extends string> = {
  label: string;
  options: Record<Value, string>;
  value: Value;
  onChange: (value: Value) => void;
};

function Pick<Value extends string>({ label, options, value, onChange }: PickProps<Value>) {
  return (
    <Field label={label}>
      {(id) => (
        <select id={id} className="field" value={value} onChange={(event) => onChange(event.target.value as Value)}>
          {/* What it was set to may be gone. */}
          {!(value in options) && <option value={value}>Unavailable</option>}
          {Object.entries<string>(options).map(([each, name]) => (
            <option key={each} value={each}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

type TasksProps = { settings: Settings<"taskList">; page: LivePage };

/** A dashboard's own tasks, including every finished one. */
function DashboardTasks({ settings, page }: TasksProps) {
  const { data, error } = useContents(page.id, settings.from === "inside");
  return <Tasks tasks={data?.tasks} error={error} settings={settings} page={page} />;
}

/** Tasks from the whole planner. The finished ones are only those of the last two days, as on Today. */
function AllTasks({ settings, page }: TasksProps) {
  const { data, error } = useTaskList();
  return <Tasks tasks={data} error={error} settings={settings} page={page} />;
}

function Tasks({ tasks, error, settings, page }: TasksProps & { tasks?: TaskSummary[]; error: Error | null }) {
  if (!tasks) return error ? <LoadProblem error={error} nothing /> : <SkeletonList label="Loading tasks…" />;
  const filtered = settings.tag || settings.person || settings.dates !== "any";
  return (
    <div className="grid gap-2">
      {error && <LoadProblem error={error} />}
      <TaskList
        tasks={tasksFor(tasks, settings, page.today)}
        today={page.today}
        byDay={settings.byDay}
        view={JSON.stringify(settings)}
        empty={filtered ? "No tasks match this block’s settings." : "No tasks yet."}
        onOpen={page.onOpen}
      />
    </div>
  );
}

const NOTHING: never[] = [];

/** The same month or week as on the calendar screen, for one dashboard or for all. */
function LiveCalendar({ settings: { from, tag, person, view }, page }: { settings: Settings<"calendar">; page: LivePage }) {
  const { today } = page;
  const [chosen, setChosen] = useState<string | null>(null); // Null follows today into a new month.
  const [openDay, setOpenDay] = useState<OpenDay | null>(null);
  const period = periodOf(view, chosen ?? today, today);
  const tasks = useTaskList();
  const calendar = useCalendar(period.load);
  const dashboards = useDashboardList();
  const events = calendar.data?.events ?? NOTHING;
  const finished = calendar.data?.finished ?? NOTHING;
  const all = useMemo(() => toEntries(events, datedTasks(tasks.data ?? NOTHING, finished)), [events, tasks.data, finished]);
  const [freshEvents, eventSeen] = useFresh(events, calendar.data && !calendar.isPlaceholderData ? view + period.start : "");
  const [freshTasks, taskSeen] = useFresh(tasks.data ?? NOTHING, tasks.data ? "loaded" : "");

  const homes = from === "everywhere" ? null : from === "here" ? new Set([page.id]) : withInside(dashboards.data ?? NOTHING, page.id);
  const entries = matching(all, { person: person || null, tagIds: tag ? [tag] : [] }).filter((entry) => {
    const { dashboardId } = entry.kind === "event" ? entry.event : entry.task;
    return !homes || (dashboardId !== null && homes.has(dashboardId));
  });
  const actions = {
    fresh: [...freshEvents, ...freshTasks],
    onSeen: (key: string) => {
      eventSeen(key);
      taskSeen(key);
    },
    onOpen: (entry: Entry, at: Element | null) =>
      page.onOpen(
        entry.kind === "event" ? { type: "event", id: entry.event.id, date: entry.event.date } : { type: "task", id: entry.task.id },
        at,
      ),
  };
  const error = calendar.error ?? tasks.error ?? dashboards.error;
  const loading = calendar.isPending || tasks.isPending || (from === "inside" && dashboards.isPending);
  const shared = { today, entries, loading: loading && !error, ...actions };
  const filtered = Boolean(tag || person || homes);
  const whole = showsAll({ type: "calendar", props: { from, tag, person, view } });

  return (
    <div className="@container grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 aria-live="polite" className="font-medium">
          {period.title}
        </h4>
        <MovePeriod
          view={view}
          current={period.start === periodOf(view, today, today).start}
          onToday={() => setChosen(null)}
          onMove={(by) => {
            const day = movePeriod(view, chosen ?? today, by);
            setChosen(periodOf(view, day, today).start === periodOf(view, today, today).start ? null : day);
          }}
        />
      </div>
      {error && <LoadProblem error={error} />}
      {view === "month" && (
        <div className="hidden @min-[36rem]:block">
          <MonthView month={period.start} {...shared} onDay={(day, at) => setOpenDay({ day, from: at })} />
        </div>
      )}
      <div className={view === "month" ? "@min-[36rem]:hidden" : ""}>
        <Agenda days={period.agenda} unit={view} filtered={filtered} {...shared} />
      </div>
      {openDay && (
        <DayDialog
          open={openDay}
          entries={entries}
          filtered={filtered}
          today={today}
          {...actions}
          onClose={() => setOpenDay(null)}
          onAdd={whole ? (at) => page.onAdd("event", at, openDay.day) : undefined}
        />
      )}
    </div>
  );
}

function Linked({ settings: { kind }, page }: { settings: Settings<"linkedItems">; page: LivePage }) {
  const { data: links, isError } = useLinks({ type: "dashboard", id: page.id });
  if (!links) return isError ? <Problem>Links couldn’t be loaded.</Problem> : <SkeletonList label="Loading links…" />;
  const shown = links.filter((link) => kind === "any" || link.type === kind);
  if (shown.length === 0) return <p className="text-sm text-muted">Nothing here yet. Add links at the end of this page.</p>;
  return (
    <ul className="panel overflow-hidden">
      {shown.map((link) => (
        <li key={link.id} className="flex border-line not-last:border-b">
          <Choice item={link} today={page.today} onChoose={() => page.onFollow(link)} />
        </li>
      ))}
    </ul>
  );
}

function Inside({ page }: { page: LivePage }) {
  const { data: list, error } = useDashboardList();
  if (!list) return error ? <LoadProblem error={error} nothing /> : <SkeletonList label="Loading dashboards…" />;
  const inside = list.filter((each) => each.parentId === page.id);
  if (inside.length === 0) return <p className="text-sm text-muted">No sub-dashboards yet.</p>;
  return <DashboardCards dashboards={inside} list={list} onVisit={page.onVisit} />;
}

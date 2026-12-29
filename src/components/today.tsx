"use client";

import { useState } from "react";
import type { TaskSummary } from "@/server/data";
import { useToday, useTodayView } from "@/lib/browser-state";
import { formatDay } from "@/lib/dates";
import { knownTags } from "@/lib/draft";
import { groupTasks, hasAnyTag, inView, type Section } from "@/lib/today";
import { SignedOutError } from "@/lib/task-client";
import { useFresh } from "@/lib/use-fresh";
import { useTags } from "@/lib/use-tags";
import { useTaskList } from "@/lib/use-tasks";
import { useMembers } from "./planner-provider";
import { EmptyState } from "./screen";
import { SkeletonList } from "./skeleton";
import { Slide } from "./slide";
import { Switch } from "./switch";
import { TagToggle, toggled } from "./tag-chip";
import { TagManager } from "./tag-manager";
import { TaskEditor } from "./task-editor";
import { TaskRow } from "./task-row";

const VIEWS = { mine: "Mine", everyone: "Everyone" };
const LEAVE_AFTER = 900; // The same as --motion-leave, which folds the row away.
const SECTIONS: { key: Section; title: string; collapsed?: boolean }[] = [
  { key: "overdue", title: "Overdue" },
  { key: "today", title: "Today" },
  { key: "upcoming", title: "Next 7 days" },
  { key: "undated", title: "No date" },
  { key: "later", title: "Later", collapsed: true },
  { key: "done", title: "Done today", collapsed: true },
];

export function Today({ initialTasks }: { initialTasks: TaskSummary[] }) {
  const { viewer } = useMembers();
  const { data: tasks, error } = useTaskList(initialTasks);
  const today = useToday();
  const [view, setView] = useTodayView();
  const tags = useTags();
  const [chosen, setChosen] = useState<string[]>([]);
  // What was pressed to open each dialog, so it can grow out of it.
  const [managing, setManaging] = useState<{ from: Element } | null>(null);
  const [opened, setOpened] = useState<{ id: string; from: Element | null } | null>(null);
  const [leaving, setLeaving] = useState<string[]>([]);
  const [fresh, seen] = useFresh(tasks);

  function finish(id: string) {
    setLeaving((ids) => [...ids, id]);
    setTimeout(() => setLeaving((ids) => ids.filter((other) => other !== id)), LEAVE_AFTER);
  }

  // The server doesn't know this device's date or saved view, so it can't draw the list.
  if (!today || !viewer) return <SkeletonList label="Loading your tasks…" />;

  const filter = knownTags(chosen, tags); // A deleted tag must not keep hiding things.
  const inThisView = tasks.filter((task) => inView(task, view, viewer.id));
  const visible = inThisView.filter((task) => hasAnyTag(task, filter));
  // A task just ticked off keeps its place for a moment, so the tick can be seen.
  const isLeaving = (task: TaskSummary) => task.completedAt !== null && leaving.includes(task.id);
  const sections = groupTasks(
    visible.map((task) => (isLeaving(task) ? { ...task, completedAt: null } : task)),
    today,
  );
  const current = new Map(visible.map((task) => [task.id, task]));
  const open = (list: TaskSummary[]) => list.filter((task) => !task.completedAt).length;
  const othersOnly = open(inThisView) === 0 && open(tasks) > 0;
  const nothing = Object.values(sections).every((section) => section.length === 0);

  return (
    <div className="arrive">
      <div className="mb-section flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted">{formatDay(today, today)}</p>
        <Switch label="Whose tasks" options={VIEWS} value={view} onChange={setView} />
      </div>
      <div role="group" aria-label="Filter by tag" className="mb-section flex flex-wrap items-center gap-2">
        {tags.map((tag) => (
          <TagToggle
            key={tag.id}
            tag={tag}
            pressed={filter.includes(tag.id)}
            onToggle={() => setChosen(toggled(filter, tag.id))}
          />
        ))}
        {filter.length > 0 && (
          <button
            type="button"
            onClick={() => setChosen([])}
            className="min-h-9 cursor-pointer px-2 text-sm font-semibold text-accent"
          >
            Clear filter
          </button>
        )}
        <button
          type="button"
          onClick={(event) => setManaging({ from: event.currentTarget })}
          className="min-h-9 first:-ml-2 cursor-pointer px-2 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
        >
          {tags.length > 0 ? "Edit tags" : "Add tags"}
        </button>
      </div>
      {error && (
        <p role="alert" className="mb-section rounded-panel bg-danger-soft p-panel text-sm text-danger">
          {error instanceof SignedOutError ? (
            <>
              You’ve been signed out. <a href="/sign-in" className="font-semibold underline">Sign in</a>
            </>
          ) : (
            "Can’t reach the planner. This list may be out of date."
          )}
        </p>
      )}
      <Slide at={Object.keys(VIEWS).indexOf(view)}>
        {nothing ? (
          <EmptyState>
            {filter.length > 0
              ? "Nothing here with those tags."
              : othersOnly
                ? "Nothing for you right now. Everyone’s tasks are one tap away."
                : "Nothing to do. Add a task to get started."}
          </EmptyState>
        ) : (
          <div className="grid gap-section">
            {SECTIONS.map(({ key, title, collapsed }) => {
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
                        onOpen={(from) => setOpened({ id, from })}
                      />
                    );
                  })}
                </ul>
              );
              if (collapsed) {
                return (
                  <details key={key}>
                    <summary className="mb-2 min-h-target cursor-pointer content-center font-semibold">
                      {title} <span className="font-normal text-muted">{list.length}</span>
                    </summary>
                    {rows}
                  </details>
                );
              }
              return (
                <section key={key} aria-label={title}>
                  <h2 className={`mb-2 font-semibold ${key === "overdue" ? "text-danger" : ""}`}>{title}</h2>
                  {list.length > 0 ? rows : <p className="text-muted">Nothing due today.</p>}
                </section>
              );
            })}
          </div>
        )}
      </Slide>
      {managing && <TagManager from={managing.from} onClose={() => setManaging(null)} />}
      {opened && <TaskEditor key={opened.id} {...opened} today={today} onClose={() => setOpened(null)} />}
    </div>
  );
}

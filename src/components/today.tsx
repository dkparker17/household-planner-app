"use client";

import { useState } from "react";
import type { TaskSummary } from "@/server/data";
import { useToday, useTodayView } from "@/lib/browser-state";
import { formatDay } from "@/lib/dates";
import { knownTags } from "@/lib/draft";
import { groupTasks, hasAnyTag, inView, type Section, type TodayView } from "@/lib/today";
import { SignedOutError } from "@/lib/task-client";
import { useTags } from "@/lib/use-tags";
import { useTaskList } from "@/lib/use-tasks";
import { useMembers } from "./planner-provider";
import { EmptyState } from "./screen";
import { TagToggle, toggled } from "./tag-chip";
import { TagManager } from "./tag-manager";
import { TaskEditor } from "./task-editor";
import { TaskRow } from "./task-row";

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
  const [managing, setManaging] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  // The server doesn't know this device's date or saved view, so it can't draw the list.
  if (!today || !viewer) return <p className="text-muted">Loading your tasks…</p>;

  const filter = knownTags(chosen, tags); // A deleted tag must not keep hiding things.
  const inThisView = tasks.filter((task) => inView(task, view, viewer.id));
  const visible = inThisView.filter((task) => hasAnyTag(task, filter));
  const sections = groupTasks(visible, today);
  const open = (list: TaskSummary[]) => list.filter((task) => !task.completedAt).length;
  const othersOnly = open(inThisView) === 0 && open(tasks) > 0;
  const nothing = Object.values(sections).every((section) => section.length === 0);

  return (
    <>
      <div className="mb-section flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted">{formatDay(today, today)}</p>
        <ViewSwitch view={view} onChange={setView} />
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
          onClick={() => setManaging(true)}
          className="min-h-9 cursor-pointer px-2 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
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
                {list.map((task) => (
                  <TaskRow key={task.id} task={task} today={today} onOpen={() => setOpenId(task.id)} />
                ))}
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
      {managing && <TagManager onClose={() => setManaging(false)} />}
      {openId && <TaskEditor key={openId} id={openId} today={today} onClose={() => setOpenId(null)} />}
    </>
  );
}

function ViewSwitch({ view, onChange }: { view: TodayView; onChange: (view: TodayView) => void }) {
  return (
    <div role="group" aria-label="Whose tasks" className="flex gap-1 rounded-control border border-line p-1">
      {(["mine", "everyone"] as const).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={view === option}
          onClick={() => onChange(option)}
          className="min-h-9 cursor-pointer rounded-control px-4 text-sm text-muted aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-on-accent"
        >
          {option === "mine" ? "Mine" : "Everyone"}
        </button>
      ))}
    </div>
  );
}

"use client";

import { useState } from "react";
import type { TaskSummary } from "@/server/data";
import { useToday, useTodayView } from "@/lib/browser-state";
import { formatDay } from "@/lib/dates";
import { groupTasks, inView, type Section, type TodayView } from "@/lib/today";
import { SignedOutError, useTaskList } from "@/lib/use-tasks";
import { useMembers } from "./planner-provider";
import { EmptyState } from "./screen";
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
  const [openId, setOpenId] = useState<string | null>(null);

  // The server doesn't know this device's date or saved view, so it can't draw the list.
  if (!today || !viewer) return <p className="text-muted">Loading your tasks…</p>;

  const visible = tasks.filter((task) => inView(task, view, viewer.id));
  const sections = groupTasks(visible, today);
  const hidden = tasks.filter((task) => !task.completedAt).length - visible.filter((t) => !t.completedAt).length;
  const nothing = Object.values(sections).every((section) => section.length === 0);

  return (
    <>
      <div className="mb-section flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted">{formatDay(today, today)}</p>
        <ViewSwitch view={view} onChange={setView} />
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
          {hidden > 0 ? "Nothing for you right now. Everyone’s tasks are one tap away." : "Nothing to do. Add a task to get started."}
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

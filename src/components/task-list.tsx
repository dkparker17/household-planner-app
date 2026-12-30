"use client";

import type { TaskSummary } from "@/server/data";
import { byDueDay, splitTasks } from "@/lib/dashboards";
import { formatDay } from "@/lib/dates";
import { useFresh } from "@/lib/use-fresh";
import { useLeaving } from "@/lib/use-leaving";
import type { OpenItem } from "./opened-item";
import { TaskRow } from "./task-row";

type Props = {
  tasks: TaskSummary[];
  today: string;
  /** Under a heading for each day. */
  byDay?: boolean;
  /** Which tasks these are. After it changes, none of them count as new. */
  view: string;
  /** Said when there are none at all. */
  empty?: string;
  onOpen: (item: OpenItem, from: Element | null) => void;
};

/** Open tasks by date, with the finished ones folded away under them. */
export function TaskList({ tasks, today, byDay = false, view, empty, onOpen }: Props) {
  const { finish, isLeaving, asBefore } = useLeaving();
  const [fresh, seen] = useFresh(tasks, view);
  const { open, done } = splitTasks(asBefore(tasks));
  const current = new Map(tasks.map((task) => [task.id, task]));

  // Without a day above it, a row always says its own date.
  const rows = (list: TaskSummary[], day = "") => (
    <ul className="panel overflow-hidden">
      {list.map(({ id }) => {
        const task = current.get(id)!;
        return (
          <TaskRow
            key={id}
            task={task}
            today={today}
            day={day}
            leaving={isLeaving(task)}
            fresh={fresh.includes(id)}
            onSeen={() => seen(id)}
            onDone={() => finish(id)}
            onOpen={(from) => onOpen({ type: "task", id }, from)}
          />
        );
      })}
    </ul>
  );

  return (
    <>
      {open.length === 0 ? (
        (done.length > 0 || empty) && <p className="text-muted">{done.length > 0 ? "Everything is done." : empty}</p>
      ) : byDay ? (
        <div className="grid gap-4">
          {byDueDay(open, today).map(({ day, tasks }) => {
            const title = day === "late" ? "Overdue" : day === "none" ? "No date" : day === today ? `Today, ${formatDay(day, today)}` : formatDay(day, today);
            return (
              <section key={day} aria-label={title}>
                <h4 className={`mb-2 text-sm font-semibold ${day === "late" ? "text-danger" : day === today ? "text-action" : ""}`}>{title}</h4>
                {rows(tasks, day)}
              </section>
            );
          })}
        </div>
      ) : (
        rows(open)
      )}
      {done.length > 0 && (
        <Folded title="Done" count={done.length}>
          {rows(done)}
        </Folded>
      )}
    </>
  );
}

export function Folded({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <details>
      <summary className="min-h-target cursor-pointer content-center text-sm font-medium">
        {title} <span className="font-normal text-muted">{count}</span>
      </summary>
      {children}
    </details>
  );
}

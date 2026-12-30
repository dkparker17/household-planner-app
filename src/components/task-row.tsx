"use client";

import type { TaskSummary } from "@/server/data";
import { everyText } from "@/lib/calendar";
import { formatClock, formatDue, overdueBy } from "@/lib/dates";
import { useCompleteTask } from "@/lib/use-tasks";
import { Icon } from "./icon";
import { ItemDetails, ItemPeople, Pulse } from "./item-details";
import { Row } from "./row";

type Props = {
  task: TaskSummary;
  today: string;
  /** The day it is listed under, so its date isn't repeated. Today, unless given. */
  day?: string;
  /** Just finished, and about to fold away. */
  leaving: boolean;
  /** Just added or changed, here or by someone else. */
  fresh: boolean;
  onSeen: () => void;
  onDone: () => void;
  onOpen: (row: Element | null) => void;
};

/** An icon as well as red, so it never depends on color alone. */
const Late = ({ children }: { children: string }) => (
  <span className="flex items-center gap-1 font-semibold text-danger">
    <Icon name="warn" />
    {children}
  </span>
);

export function TaskRow({ task, today, day = today, leaving, fresh, onSeen, onDone, onOpen }: Props) {
  const complete = useCompleteTask(task.id);
  const done = task.completedAt !== null;
  const overdue = !done && task.dueDate !== null && task.dueDate < today;

  return (
    <Row item={task} className={`relative isolate [.card_&]:px-1 border-line not-last:border-b hover:bg-soft ${leaving ? "leaving" : ""}`}>
      {fresh && !leaving && <Pulse key={task.version} onSeen={onSeen} />}
      <div className={`flex min-h-0 items-start gap-1 pr-3 ${leaving ? "overflow-hidden" : ""}`}>
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={task.title}
          onClick={() => {
            if (!done) onDone();
            complete.mutate(!done);
          }}
          className="z-1 my-1 grid size-target shrink-0 cursor-pointer place-items-center rounded-control"
        >
          <span
            className={`grid size-5 place-items-center rounded-pill border-2 ${done ? "border-action bg-action text-on-action" : "border-muted"} ${leaving ? "ring-once" : ""}`}
          >
            {done && <Icon name="check" className="size-3.5" />}
          </span>
        </button>
        <div className="min-w-0 flex-1 py-3.5">
          <button
            type="button"
            onClick={(event) => onOpen(event.currentTarget.closest("li"))}
            // Stretched over the whole row, so any part of it opens the task.
            className={`cursor-pointer text-left wrap-anywhere after:absolute after:inset-0 ${done ? "text-muted line-through" : ""}`}
          >
            {task.title}
          </button>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            {task.priority === "high" && !done && <Late>High priority</Late>}
            {overdue ? (
              <Late>{overdueBy(task.dueDate!, today)}</Late>
            ) : task.dueDate !== day ? (
              task.dueDate && <span>{formatDue(task, today)}</span>
            ) : (
              task.dueTime && <span>{formatClock(task.dueTime)}</span>
            )}
            {task.repeats && !done && (
              <span className="flex items-center gap-1">
                <Icon name="repeat" />
                {everyText(task.repeats)}
              </span>
            )}
            <ItemDetails {...task} />
          </p>
        </div>
        <ItemPeople to={task.assigneeId} />
      </div>
    </Row>
  );
}

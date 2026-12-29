"use client";

import type { TaskSummary } from "@/server/data";
import { formatDay } from "@/lib/dates";
import { useTags } from "@/lib/use-tags";
import { useCompleteTask } from "@/lib/use-tasks";
import { Avatar, firstName } from "./avatar";
import { Icon } from "./icon";
import { useMembers } from "./planner-provider";
import { TagLabel } from "./tag-chip";

type Props = { task: TaskSummary; today: string; onOpen: () => void };

export function TaskRow({ task, today, onOpen }: Props) {
  const { find } = useMembers();
  const tags = useTags().filter((tag) => task.tagIds.includes(tag.id));
  const complete = useCompleteTask(task.id);
  const done = task.completedAt !== null;
  const assignee = find(task.assigneeId);
  const overdue = !done && task.dueDate !== null && task.dueDate < today;

  return (
    <li className="relative flex items-start gap-1 border-line py-1 pr-3 not-last:border-b hover:bg-accent-soft">
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={task.title}
        onClick={() => complete.mutate(!done)}
        className="z-1 grid size-target shrink-0 cursor-pointer place-items-center rounded-control"
      >
        <span
          className={`grid size-5 place-items-center rounded-pill border-2 ${done ? "border-accent bg-accent text-on-accent" : "border-muted"}`}
        >
          {done && <Icon name="check" className="size-3.5" />}
        </span>
      </button>
      <div className="min-w-0 flex-1 py-2.5">
        <button
          type="button"
          onClick={onOpen}
          // Stretched over the whole row, so any part of it opens the task.
          className={`cursor-pointer text-left wrap-anywhere after:absolute after:inset-0 ${done ? "text-muted line-through" : ""}`}
        >
          {task.title}
        </button>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          {task.priority === "high" && !done && <span className="font-semibold text-danger">High priority</span>}
          {task.dueDate && task.dueDate !== today && (
            <span className={overdue ? "text-danger" : undefined}>{formatDay(task.dueDate, today)}</span>
          )}
          <span className="flex items-center gap-1">
            <Icon name={task.visibility} />
            {task.visibility === "shared" ? "Shared" : "Private"}
          </span>
          {task.hasNotes && (
            <span className="flex items-center gap-1">
              <Icon name="notes" />
              Notes
            </span>
          )}
          {tags.map((tag) => (
            <TagLabel key={tag.id} tag={tag} />
          ))}
        </p>
      </div>
      {assignee && (
        <span className="flex items-center gap-2 py-2.5 text-sm text-muted">
          <Avatar member={assignee} />
          <span className="sr-only sm:not-sr-only">{assignee.isViewer ? "Me" : firstName(assignee)}</span>
        </span>
      )}
    </li>
  );
}

"use client";

import type { TaskSummary } from "@/server/data";
import { formatDay, overdueBy } from "@/lib/dates";
import { useTags } from "@/lib/use-tags";
import { useCompleteTask } from "@/lib/use-tasks";
import { Avatar, assigneeName } from "./avatar";
import { Icon, StateIcon } from "./icon";
import { useMembers } from "./planner-provider";
import { TagLabel } from "./tag-chip";

type Props = {
  task: TaskSummary;
  today: string;
  /** Just finished, and about to fold away. */
  leaving: boolean;
  /** Just added or changed, here or by someone else. */
  fresh: boolean;
  onSeen: () => void;
  onDone: () => void;
  onOpen: (row: Element | null) => void;
};

export function TaskRow({ task, today, leaving, fresh, onSeen, onDone, onOpen }: Props) {
  const { members, assigned } = useMembers();
  const tags = useTags().filter((tag) => task.tagIds.includes(tag.id));
  const complete = useCompleteTask(task.id);
  const done = task.completedAt !== null;
  const people = assigned(task.assigneeId);
  const overdue = !done && task.dueDate !== null && task.dueDate < today;

  return (
    <li className={`relative isolate border-line not-last:border-b hover:bg-accent-soft ${leaving ? "leaving" : ""}`}>
      {fresh && !leaving && (
        // A new key replays it when the task changes again.
        <span
          key={task.version}
          aria-hidden="true"
          onAnimationEnd={onSeen}
          className="pulse-once absolute inset-0 -z-1 bg-accent-soft"
        />
      )}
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
            className={`grid size-5 place-items-center rounded-pill border-2 ${done ? "border-accent bg-accent text-on-accent" : "border-muted"} ${leaving ? "ring-once" : ""}`}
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
            {task.priority === "high" && !done && <span className="font-semibold text-danger">High priority</span>}
            {task.dueDate && task.dueDate !== today && (
              <span className={overdue ? "text-danger" : undefined}>
                {overdue ? overdueBy(task.dueDate, today) : formatDay(task.dueDate, today)}
              </span>
            )}
            <span className="flex items-center gap-1">
              <StateIcon options={["shared", "private"]} value={task.visibility} />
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
        {people.length > 0 && (
          <span className="flex items-center gap-2 py-3.5 text-sm text-muted">
            <span className="flex gap-1">
              {people.map((person) => (
                <Avatar key={person.id} member={person} />
              ))}
            </span>
            <span className="sr-only sm:not-sr-only">{assigneeName(task.assigneeId, members)}</span>
          </span>
        )}
      </div>
    </li>
  );
}

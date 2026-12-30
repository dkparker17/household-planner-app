import { useState } from "react";
import type { TaskSummary } from "@/server/data";

const LEAVE_AFTER = 900; // The same as --motion-leave, which folds the row away.

/** A task just ticked off keeps its place for a moment, so the tick can be seen. */
export function useLeaving() {
  const [leaving, setLeaving] = useState<string[]>([]);
  function finish(id: string) {
    setLeaving((ids) => [...ids, id]);
    setTimeout(() => setLeaving((ids) => ids.filter((other) => other !== id)), LEAVE_AFTER);
  }
  const isLeaving = (task: TaskSummary) => task.completedAt !== null && leaving.includes(task.id);
  /** The list as it was before those ticks, for deciding where each row goes. */
  const asBefore = (tasks: TaskSummary[]) => tasks.map((task) => (isLeaving(task) ? { ...task, completedAt: null } : task));
  return { finish, isLeaving, asBefore };
}

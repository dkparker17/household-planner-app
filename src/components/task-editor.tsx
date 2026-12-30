"use client";

import type { ItemRef, Task } from "@/server/data";
import { repeatText } from "@/lib/calendar";
import { formatClock, formatDay } from "@/lib/dates";
import { toDraft, type Draft } from "@/lib/draft";
import { explain, NO_CONNECTION } from "@/lib/task-client";
import { useDashboardNames } from "@/lib/use-dashboards";
import { useTagNames } from "@/lib/use-tags";
import { useDeleteTask, useTask, useUpdateTask } from "@/lib/use-tasks";
import { plainText } from "@/lib/page";
import { assigneeName } from "./avatar";
import { DashboardField, useHome } from "./dashboard-field";
import { ItemEditor } from "./item-editor";
import { PageField } from "./page-field";
import { useMembers } from "./planner-provider";
import { TaskRepeatFields } from "./repeat-fields";
import { TagPicker } from "./tag-picker";
import { AssigneeField, DueFields, Field, OwnerVisibility } from "./task-fields";

type Props = {
  id: string;
  today: string;
  from: Element | null;
  onClose: () => void;
  /** Opens a linked item instead. */
  onOpen: (item: ItemRef) => void;
};

export function TaskEditor({ id, today, from, onClose, onOpen }: Props) {
  const { members } = useMembers();
  const { data: answer, isError } = useTask(id);
  const update = useUpdateTask();
  const remove = useDeleteTask();
  const tagNames = useTagNames();
  const dashboardName = useDashboardNames();

  return (
    <ItemEditor<Task, Draft>
      noun="task"
      item={answer?.ok ? answer.task : undefined}
      unopened={answer && !answer.ok ? explain(answer) : isError ? NO_CONNECTION : ""}
      from={from}
      onClose={onClose}
      today={today}
      onOpen={onOpen}
      toDraft={toDraft}
      labels={LABELS}
      texts={["title", "page"]}
      describe={{
        title: (v) => v.title,
        page: (v) => plainText(v.page) || "No notes",
        dueDate: (v) => (v.dueDate ? formatDay(v.dueDate, today) : "No date"),
        dueTime: (v) => (v.dueTime ? formatClock(v.dueTime) : "No time"),
        priority: (v) => (v.priority === "high" ? "High" : "Normal"),
        assigneeId: (v) => assigneeName(v.assigneeId, members),
        visibility: (v) => (v.visibility === "shared" ? "Shared" : "Private"),
        tagIds: (v) => tagNames(v.tagIds),
        dashboardId: (v) => dashboardName(v.dashboardId),
        repeats: (v) => (v.repeats ? repeatText(v.repeats, today) : "Doesn’t repeat"),
      }}
      save={async ({ id, version }, changes) => {
        const answer = await update.mutateAsync({ id, version, changes });
        return answer.ok ? { saved: answer.task } : answer;
      }}
      saving={update.isPending}
      remove={async ({ id }) => {
        const answer = await remove.mutateAsync(id);
        return answer.ok ? undefined : answer;
      }}
      removing={remove.isPending}
      beforeDelete={({ repeats, completedAt }) => (repeats && !completedAt ? STOPS : null)}
      explain={(refusal) => explain(refusal as Parameters<typeof explain>[0])}
      news={(before, latest) => (latest.completedAt && !before.completedAt ? " It’s also been marked done." : "")}
      fields={(draft, set, task) => <TaskFields draft={draft} set={set} task={task} today={today} />}
    />
  );
}

type FieldsProps = { draft: Draft; set: (values: Partial<Draft>) => void; task: Task; today: string };

function TaskFields({ draft, set, task, today }: FieldsProps) {
  const { assigned } = useMembers();
  const home = useHome("dashboardId", draft, set);
  const mustShare = assigned(draft.assigneeId).some((person) => !person.isViewer);
  return (
    <>
      <Field label="Task">
        {(id) => (
          <input
            id={id}
            required
            maxLength={200}
            autoComplete="off"
            className="field font-semibold"
            value={draft.title}
            onChange={(event) => set({ title: event.target.value })}
          />
        )}
      </Field>
      <PageField value={draft.page} onChange={(page) => set({ page })} item={task} />
      <TagPicker value={draft.tagIds} onChange={(tagIds) => set({ tagIds })} />
      <DueFields value={draft} today={today} required={draft.repeats !== null} onChange={set} />
      <TaskRepeatFields
        value={draft.repeats}
        dueDate={draft.dueDate}
        today={today}
        savedDue={task.repeats && task.dueDate}
        onChange={set}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Priority">
          {(id) => (
            <select
              id={id}
              className="field"
              value={draft.priority}
              onChange={(event) => set({ priority: event.target.value as Draft["priority"] })}
            >
              <option value="normal">Normal</option>
              <option value="high">High</option>
            </select>
          )}
        </Field>
        <div>
          <AssigneeField
            value={draft.assigneeId}
            onChange={(assigneeId) => set({ assigneeId })}
            onlyViewer={draft.visibility === "private"}
          />
          {draft.visibility === "private" && (
            <p className="mt-1 text-sm text-muted">To assign this to anyone else, share it first.</p>
          )}
        </div>
      </div>
      <OwnerVisibility
        ownerId={task.ownerId}
        value={draft.visibility}
        mustShare={mustShare}
        onChange={(visibility) => home.set({ visibility })}
      />
      <DashboardField
        value={draft.dashboardId}
        onChange={(dashboardId) => home.set({ dashboardId })}
        visibility={draft.visibility}
        takenOutOf={home.takenOutOf}
      />
    </>
  );
}

const LABELS: Record<keyof Draft, string> = {
  title: "Task",
  page: "Notes",
  dueDate: "Due",
  dueTime: "Time",
  priority: "Priority",
  assigneeId: "Assigned to",
  visibility: "Who can see it",
  tagIds: "Tags",
  dashboardId: "Dashboard",
  repeats: "Repeats",
};

const STOPS = { text: "This task repeats. Deleting it also stops it repeating.", yes: "Delete and stop" };

"use client";

import { useImperativeHandle, useRef, useState } from "react";
import type { Task } from "@/server/data";
import { formatDay } from "@/lib/dates";
import { changedFields, knownTags, toDraft, unsavedEdits, type Draft } from "@/lib/draft";
import { explain, NO_CONNECTION } from "@/lib/task-client";
import { useTags } from "@/lib/use-tags";
import { useDeleteTask, useTask, useUpdateTask } from "@/lib/use-tasks";
import { firstName } from "./avatar";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { useMembers } from "./planner-provider";
import { SkeletonForm } from "./skeleton";
import { TagPicker } from "./tag-picker";
import { AssigneeField, DueDateField, Field, VisibilityField } from "./task-fields";

type Props = { id: string; today: string; from: Element | null; onClose: () => void };
type Closer = { requestClose: () => void };

export function TaskEditor({ id, today, from, onClose }: Props) {
  const { data: answer, isError } = useTask(id);
  const form = useRef<Closer>(null); // The form may want to ask about unsaved text first.

  return (
    <Dialog
      label={answer?.ok ? "Edit task" : "Task"}
      from={from}
      onClose={() => (form.current ? form.current.requestClose() : onClose())}
    >
      {answer?.ok ? (
        <EditorForm ref={form} task={answer.task} today={today} onClose={onClose} />
      ) : answer || isError ? (
        <Message onClose={onClose}>{answer ? explain(answer) : NO_CONNECTION}</Message>
      ) : (
        <SkeletonForm label="Opening…" />
      )}
    </Dialog>
  );
}

function Message({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="grid gap-4">
      <p role="status">{children}</p>
      <Button onClick={onClose}>Close</Button>
    </div>
  );
}

type FormProps = { ref: React.Ref<Closer>; task: Task; today: string; onClose: () => void };

function EditorForm({ ref, task, today, onClose }: FormProps) {
  const { find } = useMembers();
  const update = useUpdateTask();
  const remove = useDeleteTask();
  const tags = useTags();

  // `saved` is the task as last seen on the server. `kept` is text a conflict left unsaved.
  const [saved, setSaved] = useState(task);
  const [draft, setDraft] = useState(() => toDraft(task));
  const [kept, setKept] = useState<Partial<Draft>>({});
  const [conflict, setConflict] = useState("");
  const [problem, setProblem] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const set = (values: Partial<Draft>) => setDraft((current) => ({ ...current, ...values }));
  const changes = changedFields(toDraft(saved), draft);
  const hasChanges = Object.keys(changes).length > 0;
  const hasKept = Object.keys(kept).length > 0;
  const busy = update.isPending || remove.isPending;

  const owner = find(saved.ownerId);
  const assignee = find(draft.assigneeId);
  const other = assignee && !assignee.isViewer ? firstName(assignee) : undefined;

  function requestClose() {
    if ((hasChanges || hasKept) && !confirming && !unavailable) setConfirming(true);
    else onClose();
  }
  useImperativeHandle(ref, () => ({ requestClose }));

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const dialog = (event.currentTarget as HTMLElement).closest("dialog");
    if (busy) return;
    if (!hasChanges) return onClose();
    setProblem("");
    const sent = changes.tagIds ? { ...changes, tagIds: knownTags(changes.tagIds, tags) } : changes;
    try {
      const answer = await update.mutateAsync({ id: saved.id, version: saved.version, changes: sent });
      if (answer.ok) return onClose();
      if (answer.reason === "not_found") return setUnavailable(true);
      if (answer.reason !== "conflict") return setProblem(explain(answer));

      const { latest } = answer;
      const finished = latest.completedAt && !saved.completedAt ? " It’s also been marked done." : "";
      setConflict(`This task changed while you were editing. This is the latest version.${finished}`);
      setKept(unsavedEdits(toDraft(saved), draft, toDraft(latest), kept));
      setSaved(latest);
      setDraft(toDraft(latest));
      dialog?.scrollTo({ top: 0 }); // Save is at the bottom, and the explanation is at the top.
    } catch {
      setProblem(`${NO_CONNECTION} Your text is still here.`);
    }
  }

  async function deleteTask() {
    setProblem("");
    try {
      const answer = await remove.mutateAsync(saved.id);
      if (answer.ok) onClose();
      else if (answer.reason === "not_found") setUnavailable(true);
      else setProblem(explain(answer));
    } catch {
      setProblem(NO_CONNECTION);
    }
  }

  function reapply(fields: Partial<Draft>) {
    set(fields);
    setKept((current) =>
      Object.fromEntries(Object.entries(current).filter(([field]) => !(field in fields))),
    );
  }

  if (unavailable) {
    return <Message onClose={onClose}>This task is unavailable.</Message>;
  }

  const describe = {
    title: (v: Draft) => v.title,
    notes: (v: Draft) => v.notes || "No notes",
    dueDate: (v: Draft) => (v.dueDate ? formatDay(v.dueDate, today) : "No date"),
    priority: (v: Draft) => (v.priority === "high" ? "High" : "Normal"),
    assigneeId: (v: Draft) => {
      const person = find(v.assigneeId);
      return person ? (person.isViewer ? "Me" : firstName(person)) : "Nobody";
    },
    visibility: (v: Draft) => (v.visibility === "shared" ? "Shared" : "Private"),
    tagIds: (v: Draft) =>
      tags.filter((tag) => v.tagIds.includes(tag.id)).map((tag) => tag.name).join(", ") || "No tags",
  };

  return (
    <form onSubmit={save} className="arrive grid gap-4">
      {conflict && (
        <div role="alert" className="grid gap-3 rounded-panel bg-accent-soft p-panel text-sm">
          <p>{conflict}</p>
          {hasKept && (
            <>
              <p className="font-semibold">Your unsaved changes</p>
              <ul className="grid gap-3">
                {(Object.keys(kept) as (keyof Draft)[]).map((field) => (
                  <li key={field} className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-muted">{LABELS[field]}</p>
                      <p className="max-h-40 overflow-y-auto whitespace-pre-wrap wrap-anywhere">
                        {describe[field]({ ...draft, ...kept })}
                      </p>
                    </div>
                    <Button className="shrink-0" onClick={() => reapply({ [field]: kept[field] })}>
                      Use mine
                    </Button>
                  </li>
                ))}
              </ul>
              {Object.keys(kept).length > 1 && <Button onClick={() => reapply(kept)}>Use all of mine</Button>}
            </>
          )}
        </div>
      )}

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
      <Field label="Notes">
        {(id) => (
          <textarea
            id={id}
            rows={6}
            maxLength={100_000}
            className="field resize-y"
            value={draft.notes}
            onChange={(event) => set({ notes: event.target.value })}
          />
        )}
      </Field>
      <TagPicker value={draft.tagIds} onChange={(tagIds) => set({ tagIds })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <DueDateField value={draft.dueDate} onChange={(dueDate) => set({ dueDate })} />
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
      </div>
      <div>
        <AssigneeField
          value={draft.assigneeId}
          onChange={(assigneeId) => set({ assigneeId })}
          onlyViewer={draft.visibility === "private"}
        />
        {draft.visibility === "private" && (
          <p className="mt-1 text-sm text-muted">To assign this to someone else, share it first.</p>
        )}
      </div>
      {owner?.isViewer ? (
        <VisibilityField
          value={draft.visibility}
          assignedTo={other}
          onChange={(visibility) => set({ visibility })}
        />
      ) : (
        <p className="text-sm text-muted">
          Shared by {owner ? firstName(owner) : "the other person"}, who is the only one who can make it private.
        </p>
      )}

      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      {confirming ? (
        <div role="alert" className="flex flex-wrap items-center justify-end gap-3">
          <p className="mr-auto">Discard your changes?</p>
          <Button look="danger" onClick={onClose}>
            Discard
          </Button>
          <Button look="primary" onClick={() => setConfirming(false)}>
            Keep editing
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button look="danger" className="mr-auto" busy={remove.isPending} disabled={busy} onClick={deleteTask}>
            Delete
          </Button>
          <Button onClick={requestClose}>Cancel</Button>
          <Button type="submit" look="primary" busy={update.isPending} disabled={busy}>
            {hasKept ? "Save without the rest" : "Save"}
          </Button>
        </div>
      )}
    </form>
  );
}

const LABELS: Record<keyof Draft, string> = {
  title: "Task",
  notes: "Notes",
  dueDate: "Due",
  priority: "Priority",
  assigneeId: "Assigned to",
  visibility: "Who can see it",
  tagIds: "Tags",
};

"use client";

import { useState } from "react";
import type { Assignee, Task } from "@/server/data";
import { knownTags } from "@/lib/draft";
import { explain, NO_CONNECTION } from "@/lib/task-client";
import { useTags } from "@/lib/use-tags";
import { useCreateTask } from "@/lib/use-tasks";
import { firstName } from "./avatar";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { Icon } from "./icon";
import { useMembers } from "./planner-provider";
import { TagPicker } from "./tag-picker";
import { AssigneeField, DueDateField, VisibilityField } from "./task-fields";
import { useToast } from "./toasts";

type NewDraft = Pick<Task, "title" | "dueDate" | "assigneeId" | "visibility" | "tagIds">;
const EMPTY: NewDraft = { title: "", dueDate: null, assigneeId: null, visibility: "shared", tagIds: [] };

function AddTaskForm({ onDone, onCancel }: { onDone?: () => void; onCancel?: () => void }) {
  const { assigned } = useMembers();
  const toast = useToast();
  const create = useCreateTask();
  const tags = useTags();
  const [draft, setDraft] = useState(EMPTY);
  const [switched, setSwitched] = useState(false);
  const [problem, setProblem] = useState("");

  /** The other person, if it is for them or for both, which means it has to be shared. */
  const otherIn = (to: Assignee) => assigned(to).find((person) => !person.isViewer);
  const other = otherIn(draft.assigneeId);

  function assign(assigneeId: Assignee) {
    const mustSwitch = draft.visibility === "private" && otherIn(assigneeId) !== undefined;
    setDraft({ ...draft, assigneeId, visibility: mustSwitch ? "shared" : draft.visibility });
    setSwitched(mustSwitch);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (create.isPending || !draft.title.trim()) return;
    setProblem("");
    try {
      const answer = await create.mutateAsync({ ...draft, tagIds: knownTags(draft.tagIds, tags) });
      if (!answer.ok) return setProblem(explain(answer));
      const who = answer.task.assigneeId === "both" ? "both of you" : other && firstName(other);
      toast(`Added “${answer.task.title}”${who ? ` for ${who}` : ""}`);
      setDraft(EMPTY);
      setSwitched(false);
      onDone?.();
    } catch {
      setProblem(NO_CONNECTION);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <input
        aria-label="New task"
        placeholder="Add a task"
        required
        maxLength={200}
        autoComplete="off"
        className="field"
        value={draft.title}
        onChange={(event) => setDraft({ ...draft, title: event.target.value })}
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.5fr]">
        <DueDateField value={draft.dueDate} onChange={(dueDate) => setDraft({ ...draft, dueDate })} />
        <AssigneeField value={draft.assigneeId} onChange={assign} />
        <div className="sm:col-span-2 lg:col-span-1">
          <VisibilityField
            value={draft.visibility}
            mustShare={other !== undefined}
            onChange={(visibility) => setDraft({ ...draft, visibility })}
          />
        </div>
      </div>
      <TagPicker value={draft.tagIds} onChange={(tagIds) => setDraft((current) => ({ ...current, tagIds }))} />
      <div className="flex flex-wrap items-center justify-end gap-3">
        <p role="status" className="mr-auto text-sm text-muted">
          {switched && other && `Switched to shared so ${firstName(other)} can see it.`}
        </p>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button type="submit" look="primary" busy={create.isPending}>
          {draft.visibility === "shared" ? "Add shared task" : "Add private task"}
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
    </form>
  );
}

/** A box at the top of every screen on a computer, and an Add button on a phone. */
export function QuickAdd() {
  const [from, setFrom] = useState<Element | null>(null); // Set while the dialog is open.
  const close = () => setFrom(null);
  return (
    <>
      <div className="panel mb-section hidden p-panel lg:block">
        <AddTaskForm />
      </div>
      <button
        type="button"
        aria-label="Add a task"
        onClick={(event) => setFrom(event.currentTarget)}
        className="fixed right-gutter bottom-[calc(var(--spacing-tabbar)+var(--spacing-gutter)+env(safe-area-inset-bottom))] z-10 grid size-tabbar cursor-pointer place-items-center rounded-pill bg-accent text-on-accent shadow-accent transition-transform duration-(--motion-quick) motion-safe:active:scale-90 lg:hidden"
      >
        <Icon name="plus" className="size-6" />
      </button>
      {from && (
        <Dialog label="Add a task" from={from} focusFirstField onClose={close}>
          <AddTaskForm onDone={close} onCancel={close} />
        </Dialog>
      )}
    </>
  );
}

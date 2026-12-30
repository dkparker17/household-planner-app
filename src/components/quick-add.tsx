"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import type { Assignee, Task } from "@/server/data";
import { EVERY } from "@/lib/calendar";
import { formatDay, localDate } from "@/lib/dates";
import { knownTags } from "@/lib/draft";
import { explainEvent } from "@/lib/event-client";
import { newTimes, toWhen, type EventDraft } from "@/lib/event-draft";
import { explainNote } from "@/lib/note-client";
import { explain, NO_CONNECTION } from "@/lib/task-client";
import { useCreateEvent } from "@/lib/use-events";
import { useCreateNote } from "@/lib/use-notes";
import { useTags } from "@/lib/use-tags";
import { useCreateTask } from "@/lib/use-tasks";
import { firstName } from "./avatar";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { EventFields } from "./event-fields";
import { Icon } from "./icon";
import { useMembers } from "./planner-provider";
import { Switch } from "./switch";
import { TagPicker } from "./tag-picker";
import { AssigneeField, DueDateField, VisibilityField } from "./task-fields";
import { useToast } from "./toasts";

const KINDS = { task: "Task", event: "Event", note: "Note" };
export type Kind = keyof typeof KINDS;

type FormProps = {
  /** Kept when switching between types. */
  title: string;
  setTitle: (title: string) => void;
  day: string | null;
  hour?: number;
  onDone?: () => void;
  onCancel?: () => void;
};
type NewDraft = Pick<Task, "dueDate" | "assigneeId" | "visibility" | "tagIds">;
const EMPTY: NewDraft = { dueDate: null, assigneeId: null, visibility: "shared", tagIds: [] };

function TitleField({ kind, value, onChange }: { kind: Kind; value: string; onChange: (title: string) => void }) {
  return (
    <input
      aria-label={`New ${kind}`}
      placeholder={kind === "event" ? "Add an event" : `Add a ${kind}`}
      required
      maxLength={200}
      autoComplete="off"
      className="field"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function AddTaskForm({ title, setTitle, day, onDone, onCancel }: FormProps) {
  const { assigned } = useMembers();
  const toast = useToast();
  const create = useCreateTask();
  const tags = useTags();
  const [draft, setDraft] = useState({ ...EMPTY, dueDate: day });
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
    if (create.isPending || !title.trim()) return;
    setProblem("");
    try {
      const answer = await create.mutateAsync({ ...draft, title, tagIds: knownTags(draft.tagIds, tags) });
      if (!answer.ok) return setProblem(explain(answer));
      const who = answer.task.assigneeId === "both" ? "both of you" : other && firstName(other);
      toast(`Added “${answer.task.title}”${who ? ` for ${who}` : ""}`);
      setTitle("");
      setDraft(EMPTY);
      setSwitched(false);
      onDone?.();
    } catch {
      setProblem(NO_CONNECTION);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <TitleField kind="task" value={title} onChange={setTitle} />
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

/** Shared, for both and an hour long, unless changed. */
const newEvent = (day: string | null, hour?: number): Omit<EventDraft, "title" | "page"> => ({
  when: newTimes(day, new Date(), hour),
  person: "both",
  visibility: "shared",
  location: "",
  tagIds: [],
  repeats: null,
});

function AddEventForm({ title, setTitle, day, hour, onDone, onCancel }: FormProps) {
  const { viewer } = useMembers();
  const toast = useToast();
  const create = useCreateEvent();
  const tags = useTags();
  const [draft, setDraft] = useState(() => newEvent(day, hour));
  const [problem, setProblem] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (create.isPending || !title.trim()) return;
    setProblem("");
    const { when, tagIds, ...rest } = draft;
    try {
      const answer = await create.mutateAsync({ ...rest, title, when: toWhen(when), tagIds: knownTags(tagIds, tags) });
      if (!answer.ok) return setProblem(explainEvent(answer));
      const repeats = rest.repeats ? `, then ${EVERY[rest.repeats.every].toLowerCase()}` : "";
      // It may be on a day that isn't on screen, so say which.
      toast(`Added “${answer.event.title}” on ${formatDay(when.start.slice(0, 10), localDate(new Date()))}${repeats}`);
      setTitle("");
      setDraft(newEvent(day, hour));
      onDone?.();
    } catch {
      setProblem(NO_CONNECTION);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <TitleField kind="event" value={title} onChange={setTitle} />
      <EventFields
        draft={{ ...draft, title, page: [] }}
        set={(values) => setDraft((current) => ({ ...current, ...values }))}
        ownerId={viewer?.id ?? ""}
      />
      <div className="flex flex-wrap items-center justify-end gap-3">
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button type="submit" look="primary" busy={create.isPending}>
          {draft.visibility === "shared" ? "Add shared event" : "Add private event"}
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

/** Only what a list needs. The note then opens on its own page, to write in. */
function AddNoteForm({ title, setTitle, onDone, onCancel }: FormProps) {
  const router = useRouter();
  const create = useCreateNote();
  const tags = useTags();
  const [draft, setDraft] = useState<Pick<Task, "visibility" | "tagIds">>({ visibility: "shared", tagIds: [] });
  const [problem, setProblem] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (create.isPending || !title.trim()) return;
    setProblem("");
    try {
      const answer = await create.mutateAsync({ ...draft, title, tagIds: knownTags(draft.tagIds, tags) });
      if (!answer.ok) return setProblem(explainNote(answer));
      setTitle("");
      onDone?.();
      router.push(`/notes/${answer.note.id}`);
    } catch {
      setProblem(NO_CONNECTION);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <TitleField kind="note" value={title} onChange={setTitle} />
      <VisibilityField
        value={draft.visibility}
        mustShare={false}
        onChange={(visibility) => setDraft({ ...draft, visibility })}
      />
      <TagPicker value={draft.tagIds} onChange={(tagIds) => setDraft((current) => ({ ...current, tagIds }))} />
      <div className="flex flex-wrap items-center justify-end gap-3">
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button type="submit" look="primary" busy={create.isPending}>
          {draft.visibility === "shared" ? "Add shared note" : "Add private note"}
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

const FORMS = { task: AddTaskForm, event: AddEventForm, note: AddNoteForm };

type AddProps = {
  initialKind?: Kind;
  day?: string | null;
  hour?: number;
  onDone?: () => void;
  onCancel?: () => void;
};

function AddForm({ initialKind = "task", day = null, hour, onDone, onCancel }: AddProps) {
  const [chosen, setChosen] = useState<Kind | null>(null);
  const kind = chosen ?? initialKind; // Follows the screen until someone chooses.
  const Form = FORMS[kind];
  const [title, setTitle] = useState("");
  const props = { title, setTitle, day, hour, onDone, onCancel };
  return (
    <div className="grid gap-4">
      <div className="flex">
        <Switch label="What to add" options={KINDS} value={kind} onChange={setChosen} />
      </div>
      <Form {...props} />
    </div>
  );
}

type DialogProps = { from: Element; initialKind: Kind; day?: string | null; hour?: number; onClose: () => void };

export function AddDialog({ from, initialKind, day, hour, onClose }: DialogProps) {
  return (
    <Dialog label="Add a task, event or note" from={from} focusFirstField onClose={onClose}>
      <AddForm initialKind={initialKind} day={day} hour={hour} onDone={onClose} onCancel={onClose} />
    </Dialog>
  );
}

/** A box at the top of most screens on a computer, and an Add button on a phone. */
export function QuickAdd() {
  const [from, setFrom] = useState<Element | null>(null); // Set while the dialog is open.
  const pathname = usePathname();
  const onCalendar = pathname === "/calendar"; // It needs the room, and has its own Add button.
  const initialKind = onCalendar ? "event" : pathname === "/notes" ? "note" : "task";
  if (pathname.startsWith("/notes/")) return null; // It would cover what is being written.
  return (
    <>
      {!onCalendar && (
        <div className="panel mb-section hidden p-panel lg:block">
          <AddForm initialKind={initialKind} />
        </div>
      )}
      <button
        type="button"
        aria-label="Add a task, event or note"
        onClick={(event) => setFrom(event.currentTarget)}
        className="fixed right-gutter bottom-[calc(var(--spacing-tabbar)+var(--spacing-gutter)+env(safe-area-inset-bottom))] z-10 grid size-tabbar cursor-pointer place-items-center rounded-pill bg-accent text-on-accent shadow-accent transition-transform duration-(--motion-quick) motion-safe:active:scale-90 lg:hidden"
      >
        <Icon name="plus" className="size-6" />
      </button>
      {from && <AddDialog from={from} initialKind={initialKind} onClose={() => setFrom(null)} />}
    </>
  );
}

"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Assignee, Dashboard, Task } from "@/server/data";
import { everyText } from "@/lib/calendar";
import { explainDashboard } from "@/lib/dashboard-client";
import { formatDay, localDate } from "@/lib/dates";
import { knownTags, unlessChanged } from "@/lib/draft";
import { explainEvent } from "@/lib/event-client";
import { newTimes, toWhen, type EventDraft } from "@/lib/event-draft";
import { explainNote } from "@/lib/note-client";
import { explain, NO_CONNECTION } from "@/lib/task-client";
import { useCreateDashboard } from "@/lib/use-dashboards";
import { useCreateEvent } from "@/lib/use-events";
import { useCreateNote } from "@/lib/use-notes";
import { useTags } from "@/lib/use-tags";
import { useCreateTask } from "@/lib/use-tasks";
import { firstName } from "./avatar";
import { Button } from "./button";
import { DashboardField, useHome } from "./dashboard-field";
import { Dialog } from "./dialog";
import { EventFields } from "./event-fields";
import { Icon } from "./icon";
import { IconPicker } from "./icon-picker";
import { useMembers } from "./planner-provider";
import { TaskRepeatFields } from "./repeat-fields";
import { Switch } from "./switch";
import { TagPicker } from "./tag-picker";
import { AssigneeField, DueDateField, GoalField, VisibilityField } from "./task-fields";
import { useToast } from "./toasts";

const KINDS = { task: "Task", event: "Event", note: "Note", dashboard: "Dashboard" };
const PLACEHOLDERS = { task: "Add a task", event: "Add an event", note: "Add a note", dashboard: "Dashboard Name" };
export type Kind = keyof typeof KINDS;

/** The dashboard to add to. Something for a private one starts out private. */
type Home = Pick<Dashboard, "id" | "visibility">;

type FormProps = {
  /** Kept when switching between types. */
  title: string;
  setTitle: React.Dispatch<React.SetStateAction<string>>;
  day: string | null;
  hour?: number;
  home?: Home;
  onDone?: () => void;
  onCancel?: () => void;
};

/** The title as it is now. Saving can be slow, and by then the next one may be half typed. */
function useLatest(title: string) {
  const latest = useRef(title);
  useEffect(() => {
    latest.current = title;
  }, [title]);
  return latest;
}

type NewDraft = Pick<Task, "dueDate" | "assigneeId" | "visibility" | "tagIds" | "dashboardId" | "repeats">;
const newTask = (day: string | null, home?: Home): NewDraft => ({
  dueDate: day,
  assigneeId: null,
  visibility: home?.visibility ?? "shared",
  tagIds: [],
  dashboardId: home?.id ?? null,
  repeats: null,
});

function TitleField({ kind, value, onChange }: { kind: Kind; value: string; onChange: (title: string) => void }) {
  return (
    <input
      aria-label={`New ${kind}`}
      placeholder={PLACEHOLDERS[kind]}
      required
      maxLength={200}
      autoComplete="off"
      className="field"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function AddTaskForm({ title, setTitle, day, home, onDone, onCancel }: FormProps) {
  const { assigned } = useMembers();
  const toast = useToast();
  const create = useCreateTask();
  const tags = useTags();
  const [draft, setDraft] = useState(() => newTask(day, home));
  const latestTitle = useLatest(title);
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);
  const place = useHome("dashboardId", draft, (values) => setDraft((current) => ({ ...current, ...values })));
  const [switched, setSwitched] = useState(false);
  const [problem, setProblem] = useState("");

  /** The other person, if it is for them or for both, which means it has to be shared. */
  const otherIn = (to: Assignee) => assigned(to).find((person) => !person.isViewer);
  const other = otherIn(draft.assigneeId);

  function assign(assigneeId: Assignee) {
    const mustSwitch = draft.visibility === "private" && otherIn(assigneeId) !== undefined;
    place.set({ assigneeId, ...(mustSwitch && { visibility: "shared" }) });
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
      const { repeats } = answer.task;
      toast(`Added “${answer.task.title}”${who ? ` for ${who}` : ""}${repeats ? `, ${everyText(repeats).toLowerCase()}` : ""}`);
      setTitle(unlessChanged(title, ""));
      if (latest.current === draft) {
        place.set(newTask(day, home));
        setSwitched(false);
      }
      if (latestTitle.current === title) onDone?.();
    } catch {
      setProblem(NO_CONNECTION);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <TitleField kind="task" value={title} onChange={setTitle} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.5fr]">
        <DueDateField
          value={draft.dueDate}
          required={draft.repeats !== null}
          onChange={(dueDate) => setDraft((current) => ({ ...current, dueDate }))}
        />
        <AssigneeField value={draft.assigneeId} onChange={assign} />
        <div className="sm:col-span-2 lg:col-span-1">
          <VisibilityField
            value={draft.visibility}
            mustShare={other !== undefined}
            onChange={(visibility) => place.set({ visibility })}
          />
        </div>
      </div>
      <TaskRepeatFields
        value={draft.repeats}
        dueDate={draft.dueDate}
        today={localDate(new Date())}
        onChange={(values) => setDraft((current) => ({ ...current, ...values }))}
      />
      <TagPicker value={draft.tagIds} onChange={(tagIds) => setDraft((current) => ({ ...current, tagIds }))} />
      <DashboardField
        value={draft.dashboardId}
        onChange={(dashboardId) => place.set({ dashboardId })}
        visibility={draft.visibility}
        takenOutOf={place.takenOutOf}
      />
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

/** Shared, for both and an hour long, unless changed. A private one can only be for whoever adds it. */
const newEvent = (day: string | null, hour: number | undefined, home: Home | undefined, viewerId: string): Omit<EventDraft, "title" | "page"> => ({
  when: newTimes(day, new Date(), hour),
  person: home?.visibility === "private" ? viewerId : "both",
  visibility: home?.visibility ?? "shared",
  location: "",
  tagIds: [],
  repeats: null,
  dashboardId: home?.id ?? null,
});

function AddEventForm({ title, setTitle, day, hour, home, onDone, onCancel }: FormProps) {
  const { viewer } = useMembers();
  const toast = useToast();
  const create = useCreateEvent();
  const tags = useTags();
  const [draft, setDraft] = useState(() => newEvent(day, hour, home, viewer?.id ?? ""));
  const latestTitle = useLatest(title);
  const [problem, setProblem] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (create.isPending || !title.trim()) return;
    setProblem("");
    const { when, tagIds, ...rest } = draft;
    try {
      const answer = await create.mutateAsync({ ...rest, title, when: toWhen(when), tagIds: knownTags(tagIds, tags) });
      if (!answer.ok) return setProblem(explainEvent(answer));
      const repeats = rest.repeats ? `, then ${everyText(rest.repeats).toLowerCase()}` : "";
      // It may be on a day that isn't on screen, so say which.
      toast(`Added “${answer.event.title}” on ${formatDay(when.start.slice(0, 10), localDate(new Date()))}${repeats}`);
      setTitle(unlessChanged(title, ""));
      setDraft(unlessChanged(draft, newEvent(day, hour, home, viewer?.id ?? "")));
      if (latestTitle.current === title) onDone?.();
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
      setTitle(unlessChanged(title, ""));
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

/** Like a note, it opens on its own page, where the rest is filled in. */
function AddDashboardForm({ title, setTitle, home, onDone, onCancel }: FormProps) {
  const router = useRouter();
  const create = useCreateDashboard();
  const [draft, setDraft] = useState<Pick<Dashboard, "icon" | "goal" | "visibility" | "parentId">>({
    icon: "board",
    goal: "",
    visibility: home?.visibility ?? "shared",
    parentId: home?.id ?? null,
  });
  const set = (values: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...values }));
  const place = useHome("parentId", draft, set);
  const [problem, setProblem] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (create.isPending || !title.trim()) return;
    setProblem("");
    try {
      const answer = await create.mutateAsync({ ...draft, title });
      if (!answer.ok) return setProblem(explainDashboard(answer));
      setTitle(unlessChanged(title, ""));
      onDone?.();
      router.push(`/dashboards/${answer.dashboard.id}`);
    } catch {
      setProblem(NO_CONNECTION);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <IconPicker value={draft.icon} onChange={(icon) => set({ icon })}>
        <TitleField kind="dashboard" value={title} onChange={setTitle} />
      </IconPicker>
      <GoalField value={draft.goal} onChange={(goal) => set({ goal })} />
      <VisibilityField value={draft.visibility} mustShare={false} onChange={(visibility) => place.set({ visibility })} />
      <DashboardField
        label="Inside another dashboard"
        value={draft.parentId}
        onChange={(parentId) => place.set({ parentId })}
        visibility={draft.visibility}
        takenOutOf={place.takenOutOf}
      />
      <div className="flex flex-wrap items-center justify-end gap-3">
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button type="submit" look="primary" busy={create.isPending}>
          {draft.visibility === "shared" ? "Add shared dashboard" : "Add private dashboard"}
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

const FORMS = { task: AddTaskForm, event: AddEventForm, note: AddNoteForm, dashboard: AddDashboardForm };
/** A note isn't in a dashboard. It can be linked to one. */
const KINDS_INSIDE: Partial<typeof KINDS> = { task: KINDS.task, event: KINDS.event, dashboard: KINDS.dashboard };

type AddProps = {
  initialKind?: Kind;
  initialTitle?: string;
  day?: string | null;
  hour?: number;
  home?: Home;
  onDone?: () => void;
  onCancel?: () => void;
};

function AddForm({ initialKind = "task", initialTitle = "", day = null, hour, home, onDone, onCancel }: AddProps) {
  const [kind, setKind] = useState(initialKind);
  const Form = FORMS[kind];
  const [title, setTitle] = useState(initialTitle);
  const props = { title, setTitle, day, hour, home, onDone, onCancel };
  return (
    <div className="grid gap-4">
      <div className="flex">
        <Switch label="What to add" options={home ? (KINDS_INSIDE as typeof KINDS) : KINDS} compact value={kind} onChange={setKind} />
      </div>
      <Form {...props} />
    </div>
  );
}

type DialogProps = Omit<AddProps, "onDone" | "onCancel"> & {
  from: Element | null;
  initialKind: Kind;
  /** A press beside it closes it, and what was typed is gone without a question. */
  closeOutside?: boolean;
  onClose: () => void;
};

export function AddDialog({ from, closeOutside = false, onClose, ...form }: DialogProps) {
  return (
    <Dialog label={form.home ? "Add to this dashboard" : "Add something"} from={from} focusFirstField onClose={onClose} onClickOutside={closeOutside ? onClose : undefined}>
      <AddForm {...form} onDone={onClose} onCancel={onClose} />
    </Dialog>
  );
}

/** Beside the box at the top on a computer, and floating above the tabs on a phone. */
export function QuickAdd() {
  const [from, setFrom] = useState<Element | null>(null); // Set while the dialog is open.
  const pathname = usePathname();
  const initialKind = pathname === "/calendar" ? "event" : pathname === "/notes" ? "note" : pathname === "/dashboards" ? "dashboard" : "task";
  if (/^\/(notes|dashboards)\//.test(pathname)) return null; // It would cover what is being written.
  return (
    <>
      {/* The calendar has its own Add button. */}
      {pathname !== "/calendar" && (
        <Button look="primary" onClick={(event) => setFrom(event.currentTarget)} className="hidden items-center gap-2 lg:flex">
          <Icon name="plus" />
          Add
        </Button>
      )}
      <button
        type="button"
        aria-label="Add a task, event, note or dashboard"
        onClick={(event) => setFrom(event.currentTarget)}
        className="fixed right-gutter bottom-[calc(var(--spacing-tabbar)+var(--spacing-gutter)+env(safe-area-inset-bottom))] z-10 grid size-tabbar cursor-pointer place-items-center rounded-pill bg-accent text-on-accent shadow-accent transition-transform duration-(--motion-quick) motion-safe:active:scale-90 lg:hidden"
      >
        <Icon name="plus" className="size-6" />
      </button>
      {from && <AddDialog from={from} initialKind={initialKind} closeOutside onClose={() => setFrom(null)} />}
    </>
  );
}

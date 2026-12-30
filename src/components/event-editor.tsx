"use client";

import type { ItemRef, PlannerEvent } from "@/server/data";
import { formatDay } from "@/lib/dates";
import { explainEvent } from "@/lib/event-client";
import { toEventDraft, toWhen, type EventDraft, type EventTimes } from "@/lib/event-draft";
import { NO_CONNECTION } from "@/lib/task-client";
import { useDeleteEvent, useEvent, useUpdateEvent } from "@/lib/use-events";
import { useTagNames } from "@/lib/use-tags";
import { assigneeName } from "./avatar";
import { EventFields } from "./event-fields";
import { ItemEditor } from "./item-editor";
import { useMembers } from "./planner-provider";
import { Field, NotesField } from "./task-fields";

type Props = {
  id: string;
  today: string;
  from: Element | null;
  onClose: () => void;
  /** Opens a linked item instead. */
  onOpen: (item: ItemRef) => void;
};

function describeTimes({ allDay, start, end }: EventTimes, today: string): string {
  const say = (clock: string) => {
    const [day, time] = clock.split("T");
    if (!day || !time) return "Not filled in";
    const at = new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(clock));
    return allDay ? formatDay(day, today) : `${formatDay(day, today)}, ${at}`;
  };
  return `${allDay ? "All day, " : ""}${say(start)} – ${say(end)}`;
}

export function EventEditor({ id, today, from, onClose, onOpen }: Props) {
  const { members } = useMembers();
  const { data: answer, isError } = useEvent(id);
  const update = useUpdateEvent();
  const remove = useDeleteEvent();
  const tagNames = useTagNames();

  return (
    <ItemEditor<PlannerEvent, EventDraft>
      noun="event"
      item={answer?.ok ? answer.event : undefined}
      unopened={answer && !answer.ok ? explainEvent(answer) : isError ? NO_CONNECTION : ""}
      from={from}
      onClose={onClose}
      today={today}
      onOpen={onOpen}
      toDraft={toEventDraft}
      labels={LABELS}
      describe={{
        title: (v) => v.title,
        when: (v) => describeTimes(v.when, today),
        person: (v) => assigneeName(v.person, members),
        visibility: (v) => (v.visibility === "shared" ? "Shared" : "Private"),
        location: (v) => v.location || "No place",
        tagIds: (v) => tagNames(v.tagIds),
        page: (v) => v.page || "No notes",
      }}
      save={async (event, { when, ...changes }) => {
        const answer = await update.mutateAsync({
          id: event.id,
          version: event.version,
          changes: { ...changes, ...(when && { when: toWhen(when, event.when) }) },
        });
        return answer.ok ? undefined : answer;
      }}
      saving={update.isPending}
      remove={async (id) => {
        const answer = await remove.mutateAsync(id);
        return answer.ok ? undefined : answer;
      }}
      removing={remove.isPending}
      explain={(refusal) => explainEvent(refusal as Parameters<typeof explainEvent>[0])}
      fields={(draft, set, event) => (
        <>
          <Field label="Event">
            {(id) => (
              <input
                id={id}
                required
                maxLength={200}
                autoComplete="off"
                className="field font-semibold"
                value={draft.title}
                onChange={(e) => set({ title: e.target.value })}
              />
            )}
          </Field>
          <EventFields draft={draft} set={set} ownerId={event.ownerId} saved={event.when} />
          <NotesField value={draft.page} onChange={(page) => set({ page })} />
        </>
      )}
    />
  );
}

const LABELS: Record<keyof EventDraft, string> = {
  title: "Event",
  when: "When",
  person: "Who it’s for",
  visibility: "Who can see it",
  location: "Place",
  tagIds: "Tags",
  page: "Notes",
};

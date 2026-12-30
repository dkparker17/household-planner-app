"use client";

import type { ItemRef, PlannerEvent, Which } from "@/server/data";
import { repeatText } from "@/lib/calendar";
import { formatDay } from "@/lib/dates";
import { changedFields } from "@/lib/draft";
import { explainEvent } from "@/lib/event-client";
import { toEventDraft, toWhen, type EventDraft, type EventTimes } from "@/lib/event-draft";
import { plainText } from "@/lib/page";
import { NO_CONNECTION } from "@/lib/task-client";
import { useDashboardNames } from "@/lib/use-dashboards";
import { useDeleteEvent, useEvent, useUpdateEvent } from "@/lib/use-events";
import { useTagNames } from "@/lib/use-tags";
import { assigneeName } from "./avatar";
import { EventFields } from "./event-fields";
import { ItemEditor, type Dates } from "./item-editor";
import { PageField } from "./page-field";
import { useMembers } from "./planner-provider";
import { Field } from "./task-fields";

type Props = {
  id: string;
  /** The date pressed, or null for an event that happens once or was opened as a whole. */
  date: string | null;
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

export function EventEditor({ id, date, today, from, onClose, onOpen }: Props) {
  const { members } = useMembers();
  const { data: answer, isError } = useEvent(id, date);
  const update = useUpdateEvent();
  const remove = useDeleteEvent();
  const tagNames = useTagNames();
  const dashboardName = useDashboardNames();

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
      texts={["title", "location", "page"]}
      describe={{
        title: (v) => v.title,
        when: (v) => describeTimes(v.when, today),
        person: (v) => assigneeName(v.person, members),
        visibility: (v) => (v.visibility === "shared" ? "Shared" : "Private"),
        repeats: (v) => (v.repeats ? repeatText(v.repeats, today) : "Doesn’t repeat"),
        location: (v) => v.location || "No place",
        tagIds: (v) => tagNames(v.tagIds),
        dashboardId: (v) => dashboardName(v.dashboardId),
        page: (v) => plainText(v.page) || "No notes",
      }}
      dates={(event, changes) => {
        if (!event.repeats) return null;
        const everyDate = !event.date || ["visibility", "repeats", "dashboardId"].some((field) => field in changes);
        return everyDate ? ["all"] : ["one", "all"];
      }}
      news={(before, latest) => {
        const same = Object.keys(changedFields(toEventDraft(before), toEventDraft(latest))).length === 0;
        return latest.date && same ? " The change was to another date." : "";
      }}
      save={async (event, { when, ...changes }, dates) => {
        const answer = await update.mutateAsync({
          id: event.id,
          version: event.version,
          changes: { ...changes, ...(when && { when: toWhen(when, event.when) }) },
          dates: toWhich(event, dates),
        });
        return answer.ok ? { saved: answer.event } : answer;
      }}
      saving={update.isPending}
      remove={async (event, dates) => {
        const answer = await remove.mutateAsync({ id: event.id, dates: toWhich(event, dates) });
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
          {event.repeats && !event.date && (
            <p className="text-sm text-muted">This event repeats. The times are for its first date.</p>
          )}
          <EventFields draft={draft} set={set} ownerId={event.ownerId} saved={event.when} />
          <PageField value={draft.page} onChange={(page) => set({ page })} item={event} />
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
  dashboardId: "Dashboard",
  page: "Notes",
  repeats: "Repeats",
};

/** Says which dates to change. "All" includes the date that was open, because the times typed are for that one. */
function toWhich({ date }: PlannerEvent, dates: Dates | undefined): Which | undefined {
  if (!dates) return undefined;
  if (dates.scope === "one") return { scope: "one", date: date! };
  return { scope: "all", date: date ?? undefined, reset: dates.reset };
}

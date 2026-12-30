"use client";

import { useState } from "react";
import type { EventWhen, Person } from "@/server/data";
import { EVERY } from "@/lib/calendar";
import { moveStart, type EventDraft, type EventTimes } from "@/lib/event-draft";
import type { Repeats } from "@/lib/repeats";
import { originalTime } from "@/lib/time-zone";
import { assigneeName, firstName } from "./avatar";
import { DashboardField, useHome } from "./dashboard-field";
import { useMembers } from "./planner-provider";
import { TagPicker } from "./tag-picker";
import { Field, OwnerVisibility } from "./task-fields";

type MomentProps = {
  label: string;
  value: string;
  allDay: boolean;
  min?: string;
  onChange: (clock: string) => void;
};

/** A date, and a time unless it is all day. */
function MomentField({ label, value, allDay, min = "2000-01-01", onChange }: MomentProps) {
  const [date, time] = value.split("T");
  return (
    <Field label={label}>
      {(id) => (
        <div className="flex flex-wrap gap-2">
          <input
            id={id}
            type="date"
            required
            min={min}
            max="2100-12-31"
            className="field w-auto flex-[2_1_10rem]"
            value={date}
            onChange={(event) => onChange(`${event.target.value}T${time}`)}
          />
          {!allDay && (
            <input
              type="time"
              required
              aria-label={`${label} at`}
              className="field w-auto flex-[1_1_8rem]"
              value={time}
              onChange={(event) => onChange(`${date}T${event.target.value}`)}
            />
          )}
        </div>
      )}
    </Field>
  );
}

function WhenFields({ value, onChange }: { value: EventTimes; onChange: (value: EventTimes) => void }) {
  return (
    <div className="grid gap-4">
      <label className="flex min-h-target cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-5 accent-accent"
          checked={value.allDay}
          onChange={(event) => onChange({ ...value, allDay: event.target.checked })}
        />
        All day
      </label>
      <div className="grid gap-4">
        <MomentField
          label="Starts"
          value={value.start}
          allDay={value.allDay}
          onChange={(start) => onChange(moveStart(value, start))}
        />
        <MomentField
          label="Ends"
          value={value.end}
          allDay={value.allDay}
          min={value.start.split("T")[0] || undefined}
          onChange={(end) => onChange({ ...value, end })}
        />
      </div>
    </div>
  );
}

type RepeatProps = { value: Repeats | null; start: string; onChange: (value: Repeats | null) => void };

function RepeatFields({ value, start, onChange }: RepeatProps) {
  const [month, day] = [start.slice(5, 7), Number(start.slice(8, 10))];
  const endsMonth = (value?.every === "month" && day > 28) || (value?.every === "year" && month === "02" && day === 29);
  return (
    <div>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field label="Repeats">
          {(id) => (
            <select
              id={id}
              className="field"
              value={value?.every ?? ""}
              onChange={(event) => {
                const every = event.target.value as Repeats["every"] | "";
                onChange(every ? { every, until: value?.until ?? null } : null);
              }}
            >
              <option value="">Doesn’t repeat</option>
              {Object.entries(EVERY).map(([every, name]) => (
                <option key={every} value={every}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {value && (
          <div className="arrive">
            <Field label="Last date (optional)">
              {(id) => (
                <input
                  id={id}
                  type="date"
                  min="2000-01-01"
                  max="2100-12-31"
                  className="field"
                  value={value.until ?? ""}
                  onChange={(event) => onChange({ ...value, until: event.target.value || null })}
                />
              )}
            </Field>
          </div>
        )}
      </div>
      {endsMonth && <p className="mt-1 text-sm text-muted">In a shorter month, it falls on the last day.</p>}
    </div>
  );
}

type Props = {
  draft: EventDraft;
  set: (values: Partial<EventDraft>) => void;
  ownerId: string;
  /** When it was before editing, to say which time zone it was planned in. */
  saved?: EventWhen;
};

/** Everything about an event except its title and notes. */
export function EventFields({ draft, set, ownerId, saved }: Props) {
  const { members, viewer } = useMembers();
  const [switched, setSwitched] = useState("");
  const home = useHome("dashboardId", draft, set);
  const other = members.find((member) => !member.isViewer);
  const planned = saved && !saved.allDay ? originalTime(saved.startsAt, saved.timeZone) : "";

  // A private event can only be for its owner, so changing one may change the other.
  function choosePerson(person: Person) {
    const mustShare = draft.visibility === "private" && person !== viewer?.id;
    home.set({ person, ...(mustShare && { visibility: "shared" }) });
    setSwitched(mustShare ? `Switched to shared so ${other ? firstName(other) : "the other person"} can see it.` : "");
  }
  function chooseVisibility(visibility: EventDraft["visibility"]) {
    const onlyMe = visibility === "private" && viewer && draft.person !== viewer.id;
    home.set({ visibility, ...(onlyMe && { person: viewer.id }) });
    setSwitched(onlyMe ? "A private event is just for you, so it’s now for you only." : "");
  }

  return (
    <>
      <div>
        <WhenFields value={draft.when} onChange={(when) => set({ when })} />
        {planned && !draft.when.allDay && (
          <p className="mt-1 text-sm text-muted">These times are where you are now. It starts at {planned}.</p>
        )}
      </div>
      <RepeatFields value={draft.repeats} start={draft.when.start} onChange={(repeats) => set({ repeats })} />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field label="Who it’s for">
          {(id) => (
            <select id={id} className="field" value={draft.person} onChange={(e) => choosePerson(e.target.value)}>
              {["both", ...members.map((member) => member.id)].map((person) => (
                <option key={person} value={person}>
                  {assigneeName(person, members)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <OwnerVisibility ownerId={ownerId} value={draft.visibility} mustShare={false} onChange={chooseVisibility} />
      </div>
      <p role="status" className="text-sm text-muted empty:hidden">
        {switched}
      </p>
      <Field label="Place">
        {(id) => (
          <input
            id={id}
            maxLength={200}
            autoComplete="off"
            className="field"
            value={draft.location}
            onChange={(event) => set({ location: event.target.value })}
          />
        )}
      </Field>
      <TagPicker value={draft.tagIds} onChange={(tagIds) => set({ tagIds })} />
      <DashboardField
        value={draft.dashboardId}
        onChange={(dashboardId) => home.set({ dashboardId })}
        visibility={draft.visibility}
        takenOutOf={home.takenOutOf}
      />
    </>
  );
}

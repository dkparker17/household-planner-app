"use client";

import { useId } from "react";
import type { Assignee, Task } from "@/server/data";
import { assigneeName, firstName } from "./avatar";
import { GlidePill } from "./glide-pill";
import { Icon } from "./icon";
import { useMembers } from "./planner-provider";

export function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-sm text-muted">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

type Due = Pick<Task, "dueDate" | "dueTime">;
type DueProps = {
  value: Due;
  today: string;
  onChange: (values: Partial<Due>) => void;
  /** A task that repeats counts from its date. */
  required?: boolean;
};

/** A time means nothing without a day, so choosing one fills in today, and clearing the day clears both. */
export function DueFields({ value: { dueDate, dueTime }, today, onChange, required }: DueProps) {
  return (
    <div className="flex flex-wrap gap-x-2 gap-y-4 *:flex-[1_1_8.5rem] *:first:flex-[1_1_9.25rem]">
      <Field label="Due">
        {(id) => (
          <input
            id={id}
            type="date"
            required={required}
            min="2000-01-01"
            max="2100-12-31"
            className="field"
            value={dueDate ?? ""}
            onChange={(event) => onChange(event.target.value ? { dueDate: event.target.value } : { dueDate: null, dueTime: null })}
          />
        )}
      </Field>
      <Field label="Time (optional)">
        {(id) => (
          <input
            id={id}
            type="time"
            className="field"
            value={dueTime ?? ""}
            onChange={(event) => {
              const time = event.target.value || null;
              onChange({ dueTime: time, ...(time && !dueDate && { dueDate: today }) });
            }}
          />
        )}
      </Field>
    </div>
  );
}

export function GoalField({ value, onChange }: { value: string; onChange: (goal: string) => void }) {
  return (
    <Field label="Goal (optional)">
      {(id) => (
        <textarea
          id={id}
          rows={2}
          maxLength={500}
          className="field field-sizing-content"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

type AssigneeProps = {
  value: Assignee;
  onChange: (to: Assignee) => void;
  /** Leaves out the other person and both, for a private task. */
  onlyViewer?: boolean;
};

export function AssigneeField({ value, onChange, onlyViewer }: AssigneeProps) {
  const { members } = useMembers();
  return (
    <Field label="Assigned to">
      {(id) => (
        <select id={id} className="field" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">Nobody</option>
          {members
            .filter((member) => member.isViewer || !onlyViewer)
            .map((member) => (
              <option key={member.id} value={member.id}>
                {assigneeName(member.id, members)}
              </option>
            ))}
          {members.length > 1 && !onlyViewer && <option value="both">{assigneeName("both", members)}</option>}
        </select>
      )}
    </Field>
  );
}

type VisibilityProps = {
  value: Task["visibility"];
  onChange: (value: Task["visibility"]) => void;
  /** The task is for the other person or for both, which rules out private. */
  mustShare: boolean;
};

export function VisibilityField({ value, onChange, mustShare }: VisibilityProps) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm text-muted">Who can see it</legend>
      <div className="relative grid grid-cols-2 gap-1 rounded-control border border-line bg-canvas p-1 [--pill:light-dark(var(--color-surface),var(--color-soft))]">
        <GlidePill at={value} />
        {(["shared", "private"] as const).map((option) => (
          <label
            key={option}
            data-active={value === option || undefined}
            className="glide-option flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-control px-3 text-sm text-muted has-checked:font-semibold has-checked:text-ink has-disabled:cursor-default has-disabled:opacity-50 has-focus-visible:outline-2 has-focus-visible:outline-action"
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={value === option}
              disabled={option === "private" && mustShare}
              onChange={() => onChange(option)}
            />
            <Icon name={option} />
            {option === "shared" ? "Shared" : "Private"}
          </label>
        ))}
      </div>
      {mustShare && (
        <p className="mt-1 text-sm text-muted">To make this private, assign it to yourself or nobody.</p>
      )}
    </fieldset>
  );
}

/** Only the owner can change who sees an item. The other person is told whose it is. */
export function OwnerVisibility({ ownerId, ...props }: VisibilityProps & { ownerId: string }) {
  const owner = useMembers().find(ownerId);
  if (owner?.isViewer) return <VisibilityField {...props} />;
  return (
    <p className="text-sm text-muted">
      Shared by {owner ? firstName(owner) : "the other person"}, who is the only one who can make it private.
    </p>
  );
}

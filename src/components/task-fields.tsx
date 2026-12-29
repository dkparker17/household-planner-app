"use client";

import { useId } from "react";
import type { Task } from "@/server/data";
import { firstName } from "./avatar";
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

export function DueDateField({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  return (
    <Field label="Due">
      {(id) => (
        <input
          id={id}
          type="date"
          min="2000-01-01"
          max="2100-12-31"
          className="field"
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value || null)}
        />
      )}
    </Field>
  );
}

type AssigneeProps = {
  value: string | null;
  onChange: (id: string | null) => void;
  /** Leaves out the other person, for a private task. */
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
                {member.isViewer ? "Me" : firstName(member)}
              </option>
            ))}
        </select>
      )}
    </Field>
  );
}

type VisibilityProps = {
  value: Task["visibility"];
  onChange: (value: Task["visibility"]) => void;
  /** Name of the other person if the task is assigned to them, which rules out private. */
  assignedTo?: string;
};

export function VisibilityField({ value, onChange, assignedTo }: VisibilityProps) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm text-muted">Who can see it</legend>
      <div className="relative grid grid-cols-2 gap-1 rounded-control border border-line bg-canvas p-1 [--pill:var(--color-surface)]">
        <GlidePill at={value} />
        {(["shared", "private"] as const).map((option) => (
          <label
            key={option}
            data-active={value === option || undefined}
            className="glide-option flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-control px-3 text-sm text-muted has-checked:font-semibold has-checked:text-ink has-disabled:cursor-default has-disabled:opacity-50 has-focus-visible:outline-2 has-focus-visible:outline-accent"
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={value === option}
              disabled={option === "private" && assignedTo !== undefined}
              onChange={() => onChange(option)}
            />
            <Icon name={option} />
            {option === "shared" ? "Shared" : "Private"}
          </label>
        ))}
      </div>
      {assignedTo && <p className="mt-1 text-sm text-muted">Unassign {assignedTo} to make this private.</p>}
    </fieldset>
  );
}

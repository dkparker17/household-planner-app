"use client";

import { EVERY } from "@/lib/calendar";
import { MAX_INTERVAL, type Repeats, type TaskRepeats } from "@/lib/repeats";
import { Field } from "./task-fields";

type Props = {
  value: Repeats | null;
  /** The first day, which decides the day of the month. */
  start: string;
  onChange: (value: Repeats | null) => void;
  names?: Record<Repeats["every"], string>;
  /** The earliest last date. */
  min?: string;
  /** Shown between how it repeats and its last date. */
  children?: React.ReactNode;
};

/** How something repeats, and until when. */
export function RepeatFields({ value, start, onChange, names = EVERY, min = "2000-01-01", children }: Props) {
  const [month, day] = [start.slice(5, 7), Number(start.slice(8, 10))];
  const endsMonth = (value?.every === "month" && day > 28) || (value?.every === "year" && month === "02" && day === 29);
  return (
    <div>
      <div className={`grid items-start gap-4 sm:grid-cols-2 ${children !== undefined ? "lg:grid-cols-3" : ""}`}>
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
              {Object.entries(names).map(([every, name]) => (
                <option key={every} value={every}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {value && children}
        {value && (
          <div className="arrive">
            <Field label="Last date (optional)">
              {(id) => (
                <input
                  id={id}
                  type="date"
                  min={min}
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

const OFTEN: Record<Repeats["every"], string> = { day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly" };

type TaskProps = {
  value: TaskRepeats | null;
  dueDate: string | null;
  today: string;
  onChange: (values: { repeats: TaskRepeats | null; dueDate?: string }) => void;
  /** The due date of a saved task that already repeats, to say what moving it does. */
  savedDue?: string | null;
};

/** A task can also repeat every few weeks. It needs a due date to count from, so choosing this fills in today. */
export function TaskRepeatFields({ value, dueDate, today, onChange, savedDue }: TaskProps) {
  const interval = value?.interval ?? 1;
  const moved = value && savedDue && dueDate && dueDate !== savedDue;
  return (
    <div>
      <RepeatFields
        value={value}
        start={dueDate ?? ""}
        names={OFTEN}
        min={dueDate ?? undefined}
        onChange={(next) => onChange({ repeats: next && { ...next, interval }, ...(next && !dueDate && { dueDate: today }) })}
      >
        {value && (
          <div className="arrive">
            <Field label="Every">
              {(id) => (
                <div className="flex items-center gap-2">
                  <input
                    id={id}
                    type="number"
                    inputMode="numeric"
                    required
                    min={1}
                    max={MAX_INTERVAL}
                    aria-describedby={`${id}-unit`}
                    className="field w-20"
                    value={interval || ""} // Empty while it is being retyped, and then it can't be saved.
                    onChange={(event) => onChange({ repeats: { ...value, interval: Number(event.target.value) } })}
                  />
                  <span id={`${id}-unit`} className="text-sm text-muted">
                    {value.every}
                    {interval === 1 ? "" : "s"}
                  </span>
                </div>
              )}
            </Field>
          </div>
        )}
      </RepeatFields>
      <p role="status" className="mt-1 text-sm text-muted empty:hidden">
        {value && (moved ? "The dates after this one move with it." : "Finishing it adds the next one.")}
      </p>
    </div>
  );
}

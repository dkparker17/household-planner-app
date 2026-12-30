"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { useToday } from "@/lib/browser-state";
import { dateLayout, EMPTY, readPart, readPasted, stepPart, tidy, toDate, toParts, yearFor, type Part, type Parts } from "@/lib/date-typing";
import { formatDay } from "@/lib/dates";

const COMPUTER = "(hover: hover) and (pointer: fine)";
function subscribe(onChange: () => void) {
  const query = window.matchMedia(COMPUTER);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

type Props = {
  id: string;
  /** "YYYY-MM-DD", or empty. */
  value: string;
  onChange: (value: string) => void;
  min: string;
  max: string;
  required?: boolean;
  className?: string;
};

/** A date. A phone opens its own date picker. With a mouse or trackpad there is a keyboard, so there it is typed. */
export function DateInput({ onChange, className = "", ...props }: Props) {
  const typed = useSyncExternalStore(subscribe, () => window.matchMedia(COMPUTER).matches, () => false);
  if (typed) return <TypedDate onChange={onChange} className={className} {...props} />;
  return <input type="date" className={`field ${className}`} onChange={(event) => onChange(event.target.value)} {...props} />;
}

const NAMES: Record<Part, string> = { month: "Month", day: "Day", year: "Year" };
const HINTS: Record<Part, string> = { month: "mm", day: "dd", year: "yyyy" };

/**
 * Month, day and year in one field. The cursor moves on by itself, and the year fills itself in. A browser's
 * own date field can't do that: it says nothing about a date until all of it has been typed.
 */
function TypedDate({ id, value, onChange, min, max, required = false, className }: Props & { className: string }) {
  const today = useToday() ?? "";
  const { order, mark } = dateLayout();
  const inputs = useRef<Partial<Record<Part, HTMLInputElement | null>>>({});
  // `ownYear` once the year was typed by hand, which then stays.
  const [state, setState] = useState({ value, parts: toParts(value), ownYear: false });
  if (state.value !== value) setState({ value, parts: toParts(value), ownYear: false });
  const { parts, ownYear } = state;

  const empty = !parts.month && !parts.day && (!parts.year || !ownYear);
  const date = toDate(parts);
  const problem = date
    ? date < min
      ? `Choose ${formatDay(min, today)} or later.`
      : date > max
        ? `Choose ${formatDay(max, today)} or earlier.`
        : ""
    : empty
      ? required
        ? "Enter a date."
        : ""
      : parts.month && parts.day && parts.year.length === 4
        ? "There is no such date."
        : "Finish the date, or clear it.";
  // The form then refuses to save it, as it does for the browser's own fields.
  useEffect(() => inputs.current[order[0]]?.setCustomValidity(problem));

  function show(next: Parts, own: boolean) {
    const cleared = !next.month && !next.day && !own;
    const shown = cleared ? EMPTY : next;
    // While it is unfinished, the last whole date stands.
    const said = cleared ? "" : (toDate(shown) ?? value);
    setState({ value: said, parts: shown, ownYear: own });
    if (said !== value) onChange(said);
  }

  function change(part: Part, text: string) {
    const next = { ...parts, [part]: text };
    if (part === "year") return show(next, text !== "");
    const thisYear = Number(today.slice(0, 4));
    // A year far from now was meant, for example when correcting an old date.
    const near = !parts.year || Number(parts.year) === thisYear || Number(parts.year) === thisYear + 1;
    if (part === "month" && Number(text) && !ownYear && near) next.year = yearFor(Number(text), today > min ? today : min);
    show(next, ownYear);
  }

  function go(part: Part, by: 1 | -1) {
    inputs.current[order[order.indexOf(part) + by]]?.focus();
  }

  function press(event: React.KeyboardEvent<HTMLInputElement>, part: Part) {
    const { key } = event;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (key === "ArrowLeft" || key === "ArrowRight") go(part, key === "ArrowLeft" ? -1 : 1);
    else if (key === "ArrowUp" || key === "ArrowDown") change(part, stepPart(part, parts[part], key === "ArrowUp" ? 1 : -1, today));
    else if (key === "Backspace" && !parts[part]) go(part, -1);
    else if (/^[/.\- ]$/.test(key)) {
      if (parts[part]) go(part, 1);
    } else return;
    event.preventDefault();
  }

  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      onPointerDown={(event) => {
        if (event.target instanceof HTMLInputElement) return;
        event.preventDefault();
        inputs.current[order[0]]?.focus();
      }}
      className={`field flex cursor-text items-center gap-0.5 has-focus:outline-2 has-focus:outline-offset-2 has-focus:outline-action ${className}`}
    >
      {order.map((part, index) => (
        <span key={part} className="contents">
          {index > 0 && (
            <span aria-hidden="true" className="text-muted">
              {mark}
            </span>
          )}
          <input
            ref={(input) => {
              inputs.current[part] = input;
            }}
            id={index === 0 ? id : undefined}
            aria-label={NAMES[part]}
            inputMode="numeric"
            autoComplete="off"
            placeholder={HINTS[part]}
            value={parts[part]}
            onChange={(event) => {
              const { text, done } = readPart(part, event.target.value);
              flushSync(() => change(part, text)); // Drawn first, so that moving on sees the finished part.
              if (done) go(part, 1);
            }}
            onKeyDown={(event) => press(event, part)}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
            onBlur={() => {
              const text = tidy(part, parts[part]);
              if (text !== parts[part]) change(part, text);
            }}
            onPaste={(event) => {
              const pasted = readPasted(event.clipboardData.getData("text"), order);
              if (!pasted) return;
              event.preventDefault();
              show(pasted, true);
            }}
            // The first lines up with the text in the other fields.
            className={`rounded-sm bg-transparent tabular-nums outline-none! placeholder:text-muted focus:bg-soft ${index === 0 ? "" : "text-center"} ${part === "year" ? "w-11" : "w-7.5"}`}
          />
        </span>
      ))}
    </div>
  );
}

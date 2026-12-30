"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ItemRef, LinkedItem } from "@/server/data";
import { dayAndTime, repeatText } from "@/lib/calendar";
import { formatDay } from "@/lib/dates";
import { NO_CONNECTION } from "@/lib/task-client";
import { explainLink, useFindToLink, useLinks, useSetLinked } from "@/lib/use-links";
import { Button } from "./button";
import { Icon } from "./icon";
import { Field } from "./task-fields";

type Props = {
  item: ItemRef;
  today: string;
  /** Opens a linked item in place of this one. */
  onOpen: (item: ItemRef) => void;
};

/** What an item is linked to. Changes here save right away, apart from the rest of the form. */
export function LinksField({ item, today, onOpen }: Props) {
  const { data: links, isError } = useLinks(item);
  const { mutateAsync, isPending } = useSetLinked(item);
  const [adding, setAdding] = useState(false);
  const [removed, setRemoved] = useState<LinkedItem | null>(null);
  const [problem, setProblem] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);

  /** The button that was pressed is gone, so focus goes to the one that is always there. */
  function closeFinder() {
    flushSync(() => setAdding(false));
    addButton.current?.focus();
  }

  async function set(other: LinkedItem, linked: boolean) {
    setProblem("");
    try {
      const answer = await mutateAsync({ other, linked });
      if (!answer.ok) return setProblem(explainLink(answer));
      setRemoved(linked ? null : other);
      closeFinder();
    } catch {
      setProblem(NO_CONNECTION);
    }
  }

  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm text-muted">Links</legend>
      {links && links.length > 0 && (
        <ul className="mb-2 overflow-hidden rounded-control border border-line">
          {links.map((link) => (
            <li key={link.id} className="flex items-center border-line not-last:border-b">
              <Choice item={link} today={today} onChoose={() => onOpen(link)} />
              <button
                type="button"
                aria-label={`Unlink ${link.title}`}
                disabled={isPending}
                onClick={() => void set(link, false)}
                className="grid size-target shrink-0 cursor-pointer place-items-center text-muted hover:text-ink disabled:cursor-default disabled:opacity-50"
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div role="status" className="text-sm">
        {removed && (
          <p className="mb-2 flex flex-wrap items-center gap-x-2">
            <span className="wrap-anywhere">Unlinked “{removed.title}”.</span>
            <button
              type="button"
              disabled={isPending}
              onClick={() => void set(removed, true)}
              className="min-h-9 cursor-pointer font-semibold underline underline-offset-4"
            >
              Undo
            </button>
          </p>
        )}
      </div>
      {(problem || (isError && !links)) && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {problem || "Links couldn’t be loaded."}
        </p>
      )}
      {adding ? (
        <Finder
          item={item}
          today={today}
          busy={isPending}
          onChoose={(other) => void set(other, true)}
          onCancel={closeFinder}
        />
      ) : (
        <button
          ref={addButton}
          type="button"
          onClick={() => {
            setProblem("");
            setAdding(true);
          }}
          className="min-h-9 cursor-pointer rounded-pill border border-dashed border-muted px-3 text-sm text-muted hover:text-ink"
        >
          Add link
        </button>
      )}
    </fieldset>
  );
}

type FinderProps = {
  item: ItemRef;
  today: string;
  busy: boolean;
  onChoose: (item: LinkedItem) => void;
  onCancel: () => void;
};

function Finder({ item, today, busy, onChoose, onCancel }: FinderProps) {
  const [text, setText] = useState("");
  const { data: found, isError } = useFindToLink(item, text);
  return (
    <div className="unfold grid gap-3 rounded-panel border border-line p-panel">
      <Field label="Find something to link">
        {(id) => (
          <input
            id={id}
            type="search"
            autoFocus
            maxLength={200}
            autoComplete="off"
            className="field"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault(); // It would save the whole form.
            }}
          />
        )}
      </Field>
      {found && found.length > 0 && (
        <ul aria-label="Choose what to link" className="max-h-60 overflow-y-auto rounded-control border border-line">
          {found.map((other) => (
            <li key={other.id} className="flex border-line not-last:border-b">
              <Choice item={other} today={today} disabled={busy} onChoose={() => onChoose(other)} />
            </li>
          ))}
        </ul>
      )}
      {(isError || found?.length === 0) && (
        <p role="status" className="text-sm text-muted">
          {isError ? NO_CONNECTION : text.trim() ? "Nothing with that name." : "Nothing else to link yet."}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Links save right away.</p>
        <Button onClick={onCancel}>Done</Button>
      </div>
    </div>
  );
}

/** One item to press, with what it is. */
type ChoiceProps = { item: LinkedItem; today: string; disabled?: boolean; onChoose: () => void };

export function Choice({ item, today, disabled, onChoose }: ChoiceProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onChoose}
      className="flex min-h-target min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2 text-left hover:bg-accent-soft disabled:cursor-default disabled:opacity-50"
    >
      <ItemLabel item={item} today={today} />
    </button>
  );
}

/** An item's icon and title, with what it is. `part` is the text a search found. */
export function ItemLabel({ item, today, part }: { item: LinkedItem; today: string; part?: string }) {
  const done = item.type === "task" && item.completed;
  const about =
    item.type === "event"
      ? item.repeats
        ? repeatText(item.repeats, today)
        : dayAndTime(item.when, today)
      : item.type === "note" || item.type === "dashboard"
        ? item.type === "note" ? "Note" : "Dashboard"
        : done
        ? "Done"
        : item.dueDate
          ? `Due ${formatDay(item.dueDate, today)}`
          : "Task";
  return (
    <>
      <Icon name={item.type === "event" ? "calendar" : item.type === "note" ? "note" : item.type === "dashboard" ? item.icon : done ? "check" : "circle"} className="size-5 text-accent" />
      <span className="min-w-0">
        <span className={`block wrap-anywhere ${done ? "text-muted line-through" : ""}`}>{item.title}</span>
        <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
          {about}
          {item.visibility === "private" && (
            <span className="flex items-center gap-1">
              <Icon name="private" />
              Private
            </span>
          )}
        </span>
        {part && <span className="line-clamp-2 text-sm text-muted wrap-anywhere">{part}</span>}
      </span>
    </>
  );
}

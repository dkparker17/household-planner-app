"use client";

import { useId, useState } from "react";
import type { Tag } from "@/server/data";
import { TAG_COLORS, type TagColor } from "@/lib/tag-colors";
import { explain, NO_CONNECTION } from "@/lib/task-client";
import { useChangeTag } from "@/lib/use-tags";
import { Button } from "./button";
import { TAG_BACKGROUNDS } from "./tag-chip";

type Props = { tag?: Tag; onDone: (tag: Tag) => void; onCancel: () => void };

/** Adds or changes a tag. Not a form element, because it also sits inside the task forms. */
export function TagForm({ tag, onDone, onCancel }: Props) {
  const id = useId();
  const change = useChangeTag();
  const [name, setName] = useState(tag?.name ?? "");
  const [color, setColor] = useState<TagColor>(tag?.color ?? "green");
  const [problem, setProblem] = useState("");

  async function save() {
    if (change.isPending) return;
    if (!name.trim()) return setProblem("Give the tag a name.");
    setProblem("");
    try {
      const values = { name, color };
      const answer = await change.mutateAsync(
        tag ? { kind: "update", id: tag.id, values } : { kind: "create", values },
      );
      if (answer.ok) onDone(answer.tag);
      else setProblem(explain(answer));
    } catch {
      setProblem(NO_CONNECTION);
    }
  }

  return (
    <div role="group" aria-label={tag ? `Edit ${tag.name}` : "New tag"} className="unfold grid gap-3">
      <div>
        <label htmlFor={id} className="mb-1 block text-sm text-muted">
          Tag name
        </label>
        <input
          id={id}
          autoFocus
          maxLength={40}
          autoComplete="off"
          className="field"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault(); // Otherwise this would save the task around it.
            void save();
          }}
        />
      </div>
      <fieldset>
        <legend className="mb-1 text-sm text-muted">Color</legend>
        <div className="flex flex-wrap">
          {TAG_COLORS.map((option) => (
            <label key={option} className="grid size-target cursor-pointer place-items-center">
              <input
                type="radio"
                name={`${id}-color`}
                aria-label={option}
                className="peer sr-only"
                checked={color === option}
                onChange={() => setColor(option)}
              />
              <span
                className={`size-6 rounded-pill outline-offset-2 outline-ink peer-checked:outline-2 peer-focus-visible:outline-action ${TAG_BACKGROUNDS[option]}`}
              />
            </label>
          ))}
        </div>
      </fieldset>
      {!tag && <p className="text-sm text-muted">You can both see tag names, even on private tasks.</p>}
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <Button onClick={onCancel}>Cancel</Button>
        <Button look="primary" busy={change.isPending} onClick={save}>
          {tag ? "Save tag" : "Add tag"}
        </Button>
      </div>
    </div>
  );
}

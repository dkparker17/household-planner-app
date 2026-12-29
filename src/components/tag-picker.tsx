"use client";

import { useState } from "react";
import { useTags } from "@/lib/use-tags";
import { TagToggle, toggled } from "./tag-chip";
import { TagForm } from "./tag-form";

type Props = { value: string[]; onChange: (tagIds: string[]) => void };

/** Chooses tags for a task, and can add a new one on the spot. */
export function TagPicker({ value, onChange }: Props) {
  const tags = useTags();
  const [adding, setAdding] = useState(false);

  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm text-muted">Tags</legend>
      <div className="flex flex-wrap items-center gap-2">
        {tags.map((tag) => (
          <TagToggle
            key={tag.id}
            tag={tag}
            pressed={value.includes(tag.id)}
            onToggle={() => onChange(toggled(value, tag.id))}
          />
        ))}
        {!adding && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="min-h-9 cursor-pointer rounded-pill border border-dashed border-muted px-3 text-sm text-muted hover:text-ink"
          >
            New tag
          </button>
        )}
      </div>
      {adding && (
        <div className="unfold mt-3 rounded-panel border border-line p-panel">
          <TagForm
            onCancel={() => setAdding(false)}
            onDone={(tag) => {
              setAdding(false);
              onChange([...value, tag.id]);
            }}
          />
        </div>
      )}
    </fieldset>
  );
}

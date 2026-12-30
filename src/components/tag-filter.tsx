"use client";

import type { Tag } from "@/server/data";
import { TagToggle, toggled } from "./tag-chip";

type Props = {
  tags: Tag[];
  chosen: string[];
  onChange: (tagIds: string[]) => void;
  /** Anything else at the end of the row. */
  children?: React.ReactNode;
};

/** Shows items with any of the chosen tags. */
export function TagFilter({ tags, chosen, onChange, children }: Props) {
  return (
    <div role="group" aria-label="Filter by tag" className="mb-section flex flex-wrap items-center gap-2">
      {tags.map((tag) => (
        <TagToggle
          key={tag.id}
          tag={tag}
          pressed={chosen.includes(tag.id)}
          onToggle={() => onChange(toggled(chosen, tag.id))}
        />
      ))}
      {chosen.length > 0 && (
        <button
          type="button"
          onClick={() => onChange([])}
          className="min-h-9 cursor-pointer px-2 text-sm font-semibold text-accent"
        >
          Clear tags
        </button>
      )}
      {children}
    </div>
  );
}

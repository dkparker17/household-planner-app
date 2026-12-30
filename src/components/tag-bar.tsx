"use client";

import { useState } from "react";
import { knownTags } from "@/lib/draft";
import { useTags } from "@/lib/use-tags";
import { TagFilter } from "./tag-filter";
import { TagManager } from "./tag-manager";

/** The tags a list is filtered by. A deleted tag must not keep hiding things. */
export function useChosenTags() {
  const tags = useTags();
  const [chosen, setChosen] = useState<string[]>([]);
  return [knownTags(chosen, tags), setChosen] as const;
}

type Props = { chosen: string[]; onChange: (tagIds: string[]) => void };

/** Filters a list by tag, and opens the window for editing tags. */
export function TagBar({ chosen, onChange }: Props) {
  const tags = useTags();
  const [managing, setManaging] = useState<{ from: Element } | null>(null);
  return (
    <>
      <TagFilter tags={tags} chosen={chosen} onChange={onChange}>
        <button
          type="button"
          onClick={(event) => setManaging({ from: event.currentTarget })}
          className="min-h-9 first:-ml-2 cursor-pointer px-2 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
        >
          {tags.length > 0 ? "Edit tags" : "Add tags"}
        </button>
      </TagFilter>
      {managing && <TagManager from={managing.from} onClose={() => setManaging(null)} />}
    </>
  );
}

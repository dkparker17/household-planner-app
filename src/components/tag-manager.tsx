"use client";

import { useState } from "react";
import type { Tag } from "@/server/data";
import { explain, NO_CONNECTION } from "@/lib/task-client";
import { useChangeTag, useTags } from "@/lib/use-tags";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { HoldButton } from "./hold-button";
import { TagLabel } from "./tag-chip";
import { TagForm } from "./tag-form";

type Open = { kind: "new" } | { kind: "edit" | "delete"; id: string } | null;

export function TagManager({ from, onClose }: { from: Element; onClose: () => void }) {
  const tags = useTags();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);

  return (
    <Dialog label="Tags" from={from} onClose={onClose}>
      <h2 className="font-semibold">Tags</h2>
      <p className="mt-1 text-sm text-muted">One list for both of you. Either person can change it.</p>
      <ul className="my-4 grid">
        {tags.map((tag) => (
          <li key={tag.id} className="border-line py-1 not-last:border-b">
            {open?.kind === "edit" && open.id === tag.id ? (
              <div className="py-3">
                <TagForm tag={tag} onDone={close} onCancel={close} />
              </div>
            ) : open?.kind === "delete" && open.id === tag.id ? (
              <ConfirmDelete tag={tag} onClose={close} />
            ) : (
              <div className="flex items-center justify-between gap-3">
                <TagLabel tag={tag} />
                <span className="flex shrink-0">
                  <button
                    type="button"
                    aria-label={`Edit ${tag.name}`}
                    onClick={() => setOpen({ kind: "edit", id: tag.id })}
                    className="min-h-target cursor-pointer px-3 text-sm text-muted hover:text-ink"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${tag.name}`}
                    onClick={() => setOpen({ kind: "delete", id: tag.id })}
                    className="min-h-target cursor-pointer px-3 text-sm text-danger"
                  >
                    Delete
                  </button>
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
      {open?.kind === "new" ? (
        <TagForm onDone={close} onCancel={close} />
      ) : (
        <div className="flex justify-between gap-3">
          <Button onClick={() => setOpen({ kind: "new" })}>New tag</Button>
          <Button look="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      )}
    </Dialog>
  );
}

function ConfirmDelete({ tag, onClose }: { tag: Tag; onClose: () => void }) {
  const change = useChangeTag();
  const [problem, setProblem] = useState("");

  /** True once it is gone. */
  async function remove() {
    try {
      const answer = await change.mutateAsync({ kind: "delete", id: tag.id });
      const gone = answer.ok || answer.reason === "not_found";
      if (gone) onClose();
      else setProblem(explain(answer));
      return gone;
    } catch {
      setProblem(NO_CONNECTION);
      return false;
    }
  }

  return (
    <div role="alert" className="unfold grid gap-3 py-3">
      {/* Never says how many tasks use it: some may be private to the other person. */}
      <p className="wrap-anywhere">
        Delete “{tag.name}” for both of you? It comes off everything that uses it. This can’t be undone.
      </p>
      {problem && <p className="text-sm text-danger">{problem}</p>}
      <div className="flex justify-end gap-3">
        <Button onClick={onClose}>Keep</Button>
        <HoldButton busy={change.isPending} onConfirm={remove} />
      </div>
    </div>
  );
}

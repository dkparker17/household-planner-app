"use client";

import { useState } from "react";
import { Button } from "./button";
import { AddDialog, type Kind } from "./quick-add";
import { EmptyState } from "./screen";

const LABELS: Record<Kind, string> = { task: "Add a task", event: "Add an event", note: "Add a note", dashboard: "Add a dashboard" };

/** An empty list, with the button that fills it. */
export function AddFirst({ kind, children }: { kind: Kind; children: React.ReactNode }) {
  const [from, setFrom] = useState<Element | null>(null); // Set while the dialog is open.
  return (
    <>
      <EmptyState
        action={
          <Button look="primary" onClick={(event) => setFrom(event.currentTarget)}>
            {LABELS[kind]}
          </Button>
        }
      >
        {children}
      </EmptyState>
      {from && <AddDialog from={from} initialKind={kind} closeOutside onClose={() => setFrom(null)} />}
    </>
  );
}

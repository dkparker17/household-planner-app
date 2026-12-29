"use client";

import { useEffect, useRef } from "react";

type Props = { label: string; onClose: () => void; children: React.ReactNode };

/** A native dialog, so the browser handles focus, Escape and the page behind it. */
export function Dialog({ label, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close(); // Returns focus to whatever opened it.
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault(); // The owner may want to ask about unsaved text first.
        onClose();
      }}
      onClose={() => {
        // Browsers can force a dialog shut on a second Escape.
        if (!ref.current?.open) onClose();
      }}
      className="panel-raised m-auto max-h-[calc(100dvh-var(--spacing-gutter)*2)] w-[calc(100%-var(--spacing-gutter)*2)] max-w-lg overflow-y-auto p-gutter text-ink backdrop:bg-backdrop"
    >
      {children}
    </dialog>
  );
}

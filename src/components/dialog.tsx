"use client";

import { useLayoutEffect, useRef } from "react";
import { growFrom, shrinkTo } from "@/lib/grow";

type Props = {
  label: string;
  /** What was pressed to open this. The dialog grows out of it, and back into it. */
  from?: Element | null;
  /** Start typing straight away. Otherwise a phone's keyboard would cover what was opened. */
  focusFirstField?: boolean;
  onClose: () => void;
  children: React.ReactNode;
};

/** A native dialog, so the browser handles focus, Escape and the page behind it. */
export function Dialog({ label, from, focusFirstField = false, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    (focusFirstField ? (dialog.querySelector("input") ?? dialog) : dialog).focus();
    growFrom(dialog, from);
    // A layout effect, because focus only returns to the opener if this runs before removal.
    return () => {
      const place = dialog.getBoundingClientRect();
      const { scrollTop } = dialog;
      dialog.close();
      queueMicrotask(() => {
        if (!dialog.isConnected) shrinkTo(dialog, place, scrollTop, from);
      });
    };
  }, [focusFirstField, from]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      tabIndex={-1}
      onCancel={(event) => {
        event.preventDefault(); // The owner may want to ask about unsaved text first.
        onClose();
      }}
      onClose={() => {
        // Browsers can force a dialog shut on a second Escape.
        if (!ref.current?.open) onClose();
      }}
      className="panel-raised m-auto max-h-[calc(100svh-var(--spacing-gutter)*2)] w-[calc(100%-var(--spacing-gutter)*2)] max-w-lg overflow-y-auto overscroll-contain p-gutter text-ink outline-none backdrop:bg-backdrop"
    >
      <div>{children}</div>
    </dialog>
  );
}

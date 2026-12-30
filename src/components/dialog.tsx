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
  /** A click beside the dialog. Leave it out where typed text would be lost without a question. */
  onClickOutside?: () => void;
  /** Keeps its top edge in place while its content grows, and stays above a phone's keyboard. */
  atTop?: boolean;
  children: React.ReactNode;
};

/** A native dialog, so the browser handles focus, Escape and the page behind it. */
export function Dialog({ label, from, focusFirstField = false, onClose, onClickOutside, atTop = false, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  // Selecting text can end beside the dialog, so the press has to start there too.
  const pressedOutside = useRef(false);

  /** The page behind belongs to the dialog element, and so does the dialog's own edge. Only the position tells them apart. */
  function isOutside({ target, clientX: x, clientY: y }: React.MouseEvent) {
    const { left, right, top, bottom } = ref.current!.getBoundingClientRect();
    return target === ref.current && (x < left || x > right || y < top || y > bottom);
  }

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
      onPointerDown={(event) => {
        pressedOutside.current = isOutside(event);
      }}
      onClick={(event) => {
        if (pressedOutside.current && isOutside(event)) onClickOutside?.();
      }}
      onCancel={(event) => {
        event.preventDefault(); // The owner may want to ask about unsaved text first.
        onClose();
      }}
      onClose={() => {
        // Browsers can force a dialog shut on a second Escape.
        if (!ref.current?.open) onClose();
      }}
      className={`panel-raised w-[calc(100%-var(--spacing-gutter)*2)] overscroll-contain text-ink outline-none backdrop:bg-backdrop ${atTop ? "mx-auto mt-[max(var(--spacing-gutter),env(safe-area-inset-top))] mb-auto max-w-2xl overflow-hidden lg:mt-8" : "m-auto max-h-[calc(100svh-var(--spacing-gutter)*2)] max-w-lg overflow-y-auto p-gutter"}`}
    >
      <div>{children}</div>
    </dialog>
  );
}

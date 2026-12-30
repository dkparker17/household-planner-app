"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "./button";

const HOLD_FOR = 900; // The same as --motion-hold, which fills the button.

type Props = { onConfirm: () => void; busy: boolean; children: React.ReactNode };

/**
 * For things that can't be undone. Press and hold until it fills; letting go early
 * drains it. The keyboard and screen readers confirm with one press, because the
 * question beside this button is already their second step.
 */
export function HoldButton({ onConfirm, busy, children }: Props) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [holding, setHolding] = useState(false);
  const [short, setShort] = useState(false);

  function release() {
    clearTimeout(timer.current);
    setHolding(false);
  }
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <span className="flex flex-wrap items-center justify-end gap-x-3">
      {/* Without words, it doesn't take the gap beside the button either. */}
      <span role="status" className="text-sm text-muted empty:-mr-3">
        {short && !holding && !busy && "Keep holding"}
      </span>
      <Button
        look="danger"
        busy={busy}
        className="touch-manipulation border border-danger select-none [-webkit-touch-callout:none]"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          setHolding(true);
          timer.current = setTimeout(() => {
            release();
            onConfirm();
          }, HOLD_FOR);
        }}
        onPointerUp={() => {
          if (holding) setShort(true);
          release();
        }}
        onPointerLeave={release}
        onPointerCancel={release}
        onContextMenu={(event) => event.preventDefault()}
        onClick={(event) => {
          if (event.detail === 0) onConfirm(); // Not a pointer.
        }}
      >
        <span
          aria-hidden="true"
          data-holding={holding || undefined}
          className="absolute inset-0 origin-left scale-x-0 bg-danger/25 transition-transform duration-(--motion-quick) ease-out data-holding:scale-x-100 data-holding:duration-(--motion-hold) data-holding:ease-linear"
        />
        <span className="relative">{children}</span>
      </Button>
    </span>
  );
}

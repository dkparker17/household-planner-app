"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "./button";
import { Icon } from "./icon";

const HOLD_FOR = 900; // The same as --motion-hold, which fills the button.

/** What it says in each phase. */
const WORDS = { idle: "Hold to delete", filling: "Keep holding", full: "Let go to delete", sent: "Let go to delete" };
type Phase = keyof typeof WORDS;

type Props = {
  /** Answers true once it is gone, so the button stays filled until it leaves the screen. */
  onConfirm: () => boolean | Promise<boolean>;
  busy: boolean;
};

/**
 * For things that hold a lot or can't be undone. Hold until it fills, then let go to delete. Letting
 * go early or sliding off drains it, so there is a way out until the last moment. Nothing moves after
 * letting go of a full button. The keyboard and
 * screen readers confirm with one press.
 */
export function HoldButton({ onConfirm, busy }: Props) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [phase, setPhase] = useState<Phase>("idle");
  useEffect(() => () => clearTimeout(timer.current), []);

  function drain() {
    clearTimeout(timer.current);
    setPhase((now) => (now === "sent" ? now : "idle"));
  }
  async function confirm() {
    if (phase === "sent") return;
    setPhase("sent");
    if (!(await onConfirm())) setPhase("idle");
  }

  return (
    <Button
      look="danger"
      busy={busy || phase === "sent"}
      aria-label={WORDS.idle}
      className="touch-manipulation active:scale-100! border border-danger select-none [-webkit-touch-callout:none]"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // A finger otherwise belongs to the button wherever it goes, and sliding off couldn't cancel.
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        clearTimeout(timer.current);
        setPhase("filling");
        timer.current = setTimeout(() => setPhase("full"), HOLD_FOR);
      }}
      onPointerUp={() => {
        if (phase === "full") void confirm();
        else drain();
      }}
      onPointerLeave={drain}
      onPointerCancel={drain}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        // Enter held down since the press that brought this button here isn't an answer to it.
        if (event.repeat) event.preventDefault();
      }}
      onClick={(event) => {
        if (event.detail === 0) void confirm(); // Not a pointer.
      }}
    >
      <span
        aria-hidden="true"
        data-filled={phase !== "idle" || undefined}
        className={`absolute inset-0 origin-left scale-x-0 bg-danger/25 transition-transform data-filled:scale-x-100 ${phase === "filling" ? "duration-(--motion-hold) ease-linear" : "duration-(--motion-quick) ease-out"}`}
      />
      {/* All in one place, so the button never changes size or moves away from a finger. */}
      <span className="relative grid">
        {(["idle", "filling", "full"] as const).map((each) => (
          <span key={each} className={`col-start-1 row-start-1 ${WORDS[each] === WORDS[phase] ? "" : "invisible"}`}>
            {WORDS[each]}
          </span>
        ))}
      </span>
    </Button>
  );
}

/**
 * A small trash button that turns into the hold-to-delete one, so a stray press on a page can't start
 * deleting it. Pressing anywhere else, moving on with the keyboard, or Escape turns it back.
 */
export function TrashButton({ onOpen, ...props }: Props & { onOpen?: () => void }) {
  const box = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    // The button that was pressed is gone, and the focus with it.
    box.current?.querySelector("button")?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  if (!open) {
    return (
      <Button
        look="icon"
        aria-label="Delete"
        title="Delete"
        className="text-danger"
        onClick={() => {
          setOpen(true);
          onOpen?.();
        }}
      >
        <Icon name="trash" className="size-5" />
      </Button>
    );
  }
  return (
    <span
      ref={box}
      className="arrive block"
      onBlur={({ relatedTarget, currentTarget }) => {
        if (relatedTarget && !currentTarget.contains(relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <HoldButton {...props} />
    </span>
  );
}

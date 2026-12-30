"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "./button";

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
      showProgress={false} // A second bar would run over the full one.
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

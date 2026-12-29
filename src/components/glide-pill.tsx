"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

const EDGES = ["left", "right", "top", "bottom"] as const;
type Place = Record<(typeof EDGES)[number], number>;

/**
 * The highlight behind the chosen option. Put it first inside a `relative` box whose
 * chosen option has `data-active`. When the choice changes, the front edge leads and
 * the back edge catches up.
 */
export function GlidePill({ at }: { at: string }) {
  const pill = useRef<HTMLSpanElement>(null);
  const last = useRef<Place | null>(null);

  function place(glide: boolean) {
    const element = pill.current;
    const box = element?.parentElement;
    if (!element || !box) return; // A last resize can be reported after leaving the screen.
    const target = box.querySelector<HTMLElement>("[data-active]");
    element.hidden = !target?.offsetWidth;
    if (!target?.offsetWidth) {
      last.current = null;
      return;
    }
    // Offsets, not on-screen positions, which are off while a dialog is still growing.
    const { offsetLeft: left, offsetTop: top, offsetWidth, offsetHeight } = target;
    const next: Place = {
      left,
      top,
      right: box.clientWidth - left - offsetWidth,
      bottom: box.clientHeight - top - offsetHeight,
    };
    const before = last.current;
    if (before && EDGES.every((edge) => before[edge] === next[edge])) return;
    for (const edge of EDGES) element.style[edge] = `${next[edge]}px`;
    // An edge moving outward is in front, because its distance to that side shrinks.
    element.style.transition =
      glide && before
        ? EDGES.map((edge) => {
            const time = next[edge] < before[edge] ? "--motion-quick" : "--motion-slow";
            return `${edge} var(${time}) var(--ease-settle)`;
          }).join(", ")
        : "none";
    last.current = next;
    box.dataset.glide = "";
  }

  useLayoutEffect(() => place(true), [at]);

  useEffect(() => {
    const observer = new ResizeObserver(() => place(false));
    observer.observe(pill.current!.parentElement!);
    return () => observer.disconnect();
  }, []);

  return <span ref={pill} hidden aria-hidden="true" className="glide-pill" />;
}

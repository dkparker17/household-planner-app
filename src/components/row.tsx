"use client";

import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { folded, useGoing } from "@/lib/going";
import { foldAway } from "@/lib/grow";

type Props = ComponentProps<"li"> & { item: { id: string; date?: string | null } };

/** One item in a list. When it is deleted it folds away, so what is below slides up instead of jumping. */
export function Row({ item: { id, date }, ...props }: Props) {
  const ref = useRef<HTMLLIElement>(null);
  const going = useGoing({ id, date });
  useLayoutEffect(() => {
    if (!going) return;
    const folding = foldAway(ref.current!);
    folding.finished.then(() => folded({ id, date })).catch(() => {}); // Undone, or no longer on screen.
    return () => folding.cancel();
  }, [going, id, date]);
  return <li ref={ref} inert={going} {...props} />;
}

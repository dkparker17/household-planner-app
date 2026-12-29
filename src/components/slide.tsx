"use client";

import { useState } from "react";

type Props = {
  /** Where this view sits among the others, so it comes in from the right side. */
  at: number;
  /** Start again with new content, instead of keeping what is inside. */
  fresh?: boolean;
  className?: string;
  children: React.ReactNode;
};

/** Slides its content in when `at` changes. Never on the first load. */
export function Slide({ at, fresh = false, className = "", children }: Props) {
  const [last, setLast] = useState({ at, motion: "" });
  if (last.at !== at) setLast({ at, motion: at > last.at ? "slide-from-right" : "slide-from-left" });
  return (
    <div key={fresh ? at : undefined} className={`${last.motion} ${className}`}>
      {children}
    </div>
  );
}

"use client";

import { useEffect, useRef } from "react";

type Props = {
  /** Jumps to the end when this changes, for something the reader just added. */
  jumpTo?: string;
  label: string;
  className: string;
  children: React.ReactNode;
};

/** A scrolling log that follows new content, unless the reader has scrolled up. */
export function StickToEnd({ jumpTo, label, className, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = box.current!;
    let atEnd = true;
    const onScroll = () => {
      atEnd = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
    };
    // Also runs when the panel appears on a phone, or its keyboard opens.
    const observer = new ResizeObserver(() => {
      if (atEnd) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    observer.observe(content.current!);
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", onScroll);
    };
  }, []);

  useEffect(() => {
    if (jumpTo) box.current!.scrollTop = box.current!.scrollHeight;
  }, [jumpTo]);

  return (
    // Focusable, so the keyboard can scroll it. Relative, so hidden labels inside don't stretch the page.
    <div ref={box} role="log" aria-label={label} tabIndex={0} className={`relative ${className}`}>
      <div ref={content}>{children}</div>
    </div>
  );
}

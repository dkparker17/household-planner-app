"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ItemRef } from "@/server/data";
import { EventEditor } from "./event-editor";
import { TaskEditor } from "./task-editor";

/** `date` is the one pressed, for a repeating event. Links open the event as a whole. */
export type OpenItem = { type: "task" | "event"; id: string;  date?: string | null };
type Props = { item: OpenItem; today: string; from: Element | null; onClose: () => void };

/** The editor for a task or event. Choosing one of its links opens that item instead. A note or dashboard has its own page. */
export function OpenedItem({ item, today, from, onClose }: Props) {
  const [current, setCurrent] = useState({ item, from });
  const router = useRouter();
  const { type, id, date = null } = current.item;
  const props = {
    id,
    today,
    from: current.from,
    onClose,
    onOpen: ({ type, id }: ItemRef) => {
      if (type === "task" || type === "event") return setCurrent({ item: { type, id }, from: null });
      onClose();
      router.push(`/${type}s/${id}`);
    },
  };
  return type === "event" ? <EventEditor key={id} date={date} {...props} /> : <TaskEditor key={id} {...props} />;
}

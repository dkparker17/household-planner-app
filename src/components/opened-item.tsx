"use client";

import { useState } from "react";
import type { ItemRef } from "@/server/data";
import { EventEditor } from "./event-editor";
import { TaskEditor } from "./task-editor";

/** `date` is the one pressed, for a repeating event. Links open the event as a whole. */
export type OpenItem = ItemRef & { date?: string | null };
type Props = { item: OpenItem; today: string; from: Element | null; onClose: () => void };

/** The editor for one item. Choosing one of its links opens that item instead. */
export function OpenedItem({ item, today, from, onClose }: Props) {
  const [current, setCurrent] = useState({ item, from });
  const { type, id, date = null } = current.item;
  const props = {
    id,
    today,
    from: current.from,
    onClose,
    onOpen: ({ type, id }: ItemRef) => setCurrent({ item: { type, id }, from: null }),
  };
  return type === "event" ? <EventEditor key={id} date={date} {...props} /> : <TaskEditor key={id} {...props} />;
}

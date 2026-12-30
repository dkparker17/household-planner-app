"use client";

import { useState } from "react";
import type { ItemRef } from "@/server/data";
import { EventEditor } from "./event-editor";
import { TaskEditor } from "./task-editor";

type Props = { item: ItemRef; today: string; from: Element | null; onClose: () => void };

/** The editor for one item. Choosing one of its links opens that item instead. */
export function OpenedItem({ item, today, from, onClose }: Props) {
  const [current, setCurrent] = useState({ item, from });
  const { type, id } = current.item;
  const Editor = type === "event" ? EventEditor : TaskEditor;
  return (
    <Editor
      key={id}
      id={id}
      today={today}
      from={current.from}
      onClose={onClose}
      onOpen={(next) => setCurrent({ item: next, from: null })}
    />
  );
}

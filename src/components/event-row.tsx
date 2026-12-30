"use client";

import type { EventSummary } from "@/server/data";
import { dayAndTime, EVERY, eventTime, repeatText } from "@/lib/calendar";
import { originalTime } from "@/lib/time-zone";
import { Icon } from "./icon";
import { ItemDetails, ItemPeople, Pulse } from "./item-details";
import { Row } from "./row";

type Props = {
  event: EventSummary;
  today: string;
  /** Listed once with its date, instead of under a day. */
  whole?: boolean;
  fresh: boolean;
  onSeen: () => void;
  onOpen: (row: Element | null) => void;
};

export function EventRow({ event, today, whole = false, fresh, onSeen, onOpen }: Props) {
  const { when } = event;
  const planned = when.allDay ? "" : originalTime(when.startsAt, when.timeZone);
  return (
    <Row item={event} className="relative isolate [.card_&]:px-1 border-line not-last:border-b hover:bg-soft">
      {fresh && <Pulse key={event.version} onSeen={onSeen} />}
      <div className="flex items-start gap-1 pr-3">
        <span className="my-1 grid size-target shrink-0 place-items-center text-action">
          <Icon name="calendar" className="size-5" />
        </span>
        <div className="min-w-0 flex-1 py-3.5">
          <button
            type="button"
            onClick={(e) => onOpen(e.currentTarget.closest("li"))}
            className="cursor-pointer text-left wrap-anywhere after:absolute after:inset-0"
          >
            {event.title}
          </button>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <span className="font-medium text-ink">{whole ? (event.repeats ? repeatText(event.repeats, today) : dayAndTime(when, today)) : eventTime(event, today)}</span>
            {planned && <span>{planned}</span>}
            {event.repeats && !whole && (
              <span className="flex items-center gap-1">
                <Icon name="repeat" />
                {EVERY[event.repeats.every]}
              </span>
            )}
            {event.location && <span className="wrap-anywhere">{event.location}</span>}
            <ItemDetails visibility={event.visibility} hasPage={event.hasPage} tagIds={event.tagIds} />
          </p>
        </div>
        <ItemPeople to={event.person} />
      </div>
    </Row>
  );
}

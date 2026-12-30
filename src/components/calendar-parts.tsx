"use client";

import { onDay, type CalendarView, type Entry } from "@/lib/calendar";
import { formatDay } from "@/lib/dates";
import { DayList } from "./agenda";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { Icon } from "./icon";
import type { EntryActions } from "./month-view";

type MoveProps = { view: CalendarView; current: boolean; onToday: () => void; onMove: (by: number) => void };

/** Goes to another month or week, and back to this one. */
export function MovePeriod({ view, current, onToday, onMove }: MoveProps) {
  return (
    <div className="flex gap-2">
      <Button disabled={current} onClick={onToday}>
        Today
      </Button>
      <Button aria-label={`Previous ${view}`} look="icon" onClick={() => onMove(-1)}>
        <Icon name="back" className="size-5" />
      </Button>
      <Button aria-label={`Next ${view}`} look="icon" onClick={() => onMove(1)}>
        <Icon name="forward" className="size-5" />
      </Button>
    </div>
  );
}

export type OpenDay = { day: string; from: Element };
type DayProps = EntryActions & {
  open: OpenDay;
  entries: Entry[];
  filtered: boolean;
  today: string;
  onClose: () => void;
  /** Leave it out where something added wouldn't show up. */
  onAdd?: (from: Element) => void;
};

/** Everything on a day that was pressed in a grid. */
export function DayDialog({ open: { day, from }, entries, filtered, today, onClose, onAdd, ...actions }: DayProps) {
  const inDay = onDay(entries, day);
  return (
    <Dialog label={formatDay(day, today)} from={from} onClose={onClose} onClickOutside={onClose}>
      <div className="grid gap-4">
        <h2 className="text-lg font-semibold">{formatDay(day, today)}</h2>
        {inDay.length > 0 ? (
          <DayList entries={inDay} day={day} today={today} {...actions} />
        ) : (
          <p className="text-muted">{filtered ? "Nothing on this day matches your filters." : "Nothing on this day."}</p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <Button onClick={onClose}>Close</Button>
          {onAdd && (
            <Button look="primary" onClick={(event) => onAdd(event.currentTarget)}>
              Add to this day
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

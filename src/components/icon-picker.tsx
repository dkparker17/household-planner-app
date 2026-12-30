"use client";

import { useId, useRef, useState } from "react";
import { DASHBOARD_ICONS, type DashboardIcon } from "@/lib/dashboard-icons";
import { Icon } from "./icon";

type Props = {
  value: DashboardIcon;
  onChange: (icon: DashboardIcon) => void;
  /** The field for its name, which the icon goes in front of. */
  children: React.ReactNode;
};

/** The dashboard's icon, before its name. Pressing it shows the others to choose from. */
export function IconPicker({ value, onChange, children }: Props) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useId();

  function choose(icon: DashboardIcon) {
    onChange(icon);
    setOpen(false);
    button.current?.focus(); // The icon that was pressed is gone.
  }

  return (
    <div className="@container grid gap-3">
      <div className="flex items-center gap-3">
        <button
          ref={button}
          type="button"
          aria-label={`Icon: ${value}`}
          title="Change the icon"
          aria-expanded={open}
          aria-controls={open ? panel : undefined}
          onClick={() => setOpen(!open)}
          className="grid size-target shrink-0 cursor-pointer place-items-center rounded-control border border-transparent bg-accent-soft text-accent hover:border-accent aria-expanded:border-accent"
        >
          <Icon name={value} className="size-5" />
        </button>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {open && (
        // 16 icons, so every row is full with 4 or 8 in it.
        <div
          id={panel}
          role="group"
          aria-label="Choose an icon"
          className="unfold grid w-fit grid-cols-4 gap-1 rounded-control border border-line bg-surface p-2 @min-[26rem]:grid-cols-8"
        >
          {DASHBOARD_ICONS.map((icon) => (
            <button
              key={icon}
              type="button"
              aria-label={icon}
              title={icon}
              aria-pressed={icon === value}
              onClick={() => choose(icon)}
              className="grid size-target cursor-pointer place-items-center rounded-control text-muted hover:bg-accent-soft hover:text-ink aria-pressed:bg-accent-soft aria-pressed:text-accent"
            >
              <Icon name={icon} className="size-5" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

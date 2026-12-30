"use client";

import { useId } from "react";
import { DASHBOARD_ICONS, type DashboardIcon } from "@/lib/dashboard-icons";
import { Icon } from "./icon";

/** Chooses a dashboard's icon from the fixed list. */
export function IconPicker({ value, onChange }: { value: DashboardIcon; onChange: (icon: DashboardIcon) => void }) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm text-muted">Icon</legend>
      <div className="flex flex-wrap gap-1">
        {DASHBOARD_ICONS.map((icon) => (
          <label
            key={icon}
            title={icon}
            className="grid size-target cursor-pointer place-items-center rounded-control border border-transparent text-muted hover:text-ink has-checked:border-accent has-checked:bg-accent-soft has-checked:text-accent has-focus-visible:outline-2 has-focus-visible:outline-accent"
          >
            <input
              type="radio"
              name={name}
              aria-label={icon}
              className="sr-only"
              checked={icon === value}
              onChange={() => onChange(icon)}
            />
            <Icon name={icon} className="size-5" />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

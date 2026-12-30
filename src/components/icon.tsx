import type { DashboardIcon } from "@/lib/dashboard-icons";

const DASHBOARD_PATHS: Record<DashboardIcon, string> = {
  board: "M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z",
  book: "M12 6.5C10 5 7 4.5 3.5 5v13.5c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5V20",
  briefcase: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  car: "M4 16v-4l2-5.5h12l2 5.5v4zM4 12h16M6 16v2.5M18 16v2.5M7.5 14h.01M16.5 14h.01",
  dumbbell: "M7 7v10M17 7v10M4 9.5v5M20 9.5v5M7 12h10",
  flag: "M6 21V4M6 5c4-2 8 2 12 0v9c-4 2-8-2-12 0",
  heart: "M12 20C5 15.5 3.5 12 3.5 9a4.3 4.3 0 0 1 8.5-1.5A4.3 4.3 0 0 1 20.5 9c0 3-1.5 6.5-8.5 11z",
  home: "M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-6h4v6",
  money: "M3 6.5h18v11H3zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5M6 12h.01M18 12h.01",
  music: "M9 17.5V5l11-2v12.5M9 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M20 15.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
  paw: "M12 12c-2.5 0-5 3-5 5.5S9 20 12 20s5 0 5-2.5S14.5 12 12 12M5.5 10v1M9.5 5.5v1.5M14.5 5.5v1.5M18.5 10v1",
  plane: "M21 3 3 10.5l6.5 3L12.5 20zM9.5 13.5 21 3",
  plant: "M12 21V11M12 14C7 14 4.5 11 4.5 6.5 9.5 6.5 12 9 12 14M12 11c0-4 2.5-6.5 7.5-6.5 0 4.5-2.5 7.5-7.5 7.5",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z",
  tools: "M14.5 6.5a4.5 4.5 0 0 1 5.5-2l-3 3 .5 2 2 .5 3-3M14.5 6.5a4.5 4.5 0 0 0 .3 3.7L5 20l-2-2 9.8-9.8",
  utensils: "M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-2.5 1-4 4-4 7.5 0 2 1.5 3 4 3",
};

const PATHS = {
  shared:
    "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c.4-3.6 3-5.5 6.5-5.5s6.1 1.9 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 6.2M18 14.8c2 .7 3.2 2.5 3.5 5.2",
  private: "M6 11h12v9H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11",
  check: "M6 12.5 10.5 17 18.5 8",
  plus: "M12 5v14M5 12h14",
  notes: "M5 7h14M5 12h14M5 17h8",
  note: "M6 3h12v18H6zM9.5 8h5M9.5 12h5M9.5 16h3",
  calendar: "M4 9h16M8 3v4M16 3v4M4 6h16v14H4z",
  back: "M14.5 5 8 12l6.5 7",
  forward: "M9.5 5 16 12l-6.5 7",
  close: "M7 7l10 10M17 7 7 17",
  circle: "M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14",
  trash: "M4 7h16M9.5 7V4h5v3M6.5 7l1 13h9l1-13M10.5 11v5M13.5 11v5",
  repeat: "M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5 20 20",
  chat: "M4 5h16v11H11l-4 4v-4H4z",
  send: "M12 19V5M6 11l6-6 6 6",
  link: "M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.6 1.6M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.6-1.6",
  indent: "M4 5h16M11 10h9M11 14h9M4 19h16M4 9.5l3 2.5-3 2.5",
  outdent: "M4 5h16M11 10h9M11 14h9M4 19h16M7 9.5 4 12l3 2.5",
  table: "M4 5h16v14H4zM4 10h16M4 14.5h16M12 5v14",
  pin: "M9 3h6M10 3v6l-3 4h10l-3-4V3M12 13v8",
  divider: "M4 12h16M8 6h8M8 18h8",
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  appearance: "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 4v16M12 8h6.5M12 12h8M12 16h6.5",
  leave: "M10 4H5v16h5M15.5 8l4 4-4 4M19.5 12H10",
  warn: "M12 4 2.8 20h18.4zM12 10v4.5M12 17.3v.1",
  redo: "M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  ...DASHBOARD_PATHS,
};

/** One icon that changes with a state, such as private to shared. The two cross over. */
export function StateIcon<T extends keyof typeof PATHS>({ options, value }: { options: readonly T[]; value: T }) {
  return (
    <span className="grid shrink-0">
      {options.map((name) => (
        <span
          key={name}
          data-on={name === value || undefined}
          className="col-start-1 row-start-1 scale-75 opacity-0 blur-(--motion-blur) transition-[opacity,filter,scale] duration-(--motion-base) data-on:scale-100 data-on:opacity-100 data-on:blur-none"
        >
          <Icon name={name} className="size-3.5" />
        </span>
      ))}
    </span>
  );
}

export function Icon({ name, className = "size-4" }: { name: keyof typeof PATHS; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`shrink-0 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${className}`}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** An item's icon in its own box, in a list or beside its name. */
export function IconTile({ icon }: { icon: DashboardIcon | "note" }) {
  return (
    <span className="grid size-target shrink-0 place-items-center rounded-control bg-soft">
      <Icon name={icon} className="size-5" />
    </span>
  );
}

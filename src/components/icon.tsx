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
  repeat: "M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4",
  send: "M12 19V5M6 11l6-6 6 6",
  link: "M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.6 1.6M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.6-1.6",
  indent: "M4 5h16M11 10h9M11 14h9M4 19h16M4 9.5l3 2.5-3 2.5",
  outdent: "M4 5h16M11 10h9M11 14h9M4 19h16M7 9.5 4 12l3 2.5",
  table: "M4 5h16v14H4zM4 10h16M4 14.5h16M12 5v14",
  divider: "M4 12h16M8 6h8M8 18h8",
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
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
          <Icon name={name} />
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

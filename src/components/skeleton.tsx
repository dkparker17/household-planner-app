const WIDTHS = ["w-3/5", "w-2/5", "w-1/2", "w-1/3"];

/** Stands in for a list while it loads, in the list's own shape so nothing jumps. */
export function SkeletonList({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="panel overflow-hidden">
        {WIDTHS.slice(0, rows).map((width) => (
          <div key={width} className="flex items-center gap-3 border-line p-3 not-last:border-b">
            <div className="skeleton size-5 shrink-0 rounded-pill" />
            <div className="grid flex-1 gap-2 py-1">
              <div className={`skeleton h-4 ${width}`} />
              <div className="skeleton h-3 w-1/4" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Stands in for the task form while a task opens. */
export function SkeletonForm({ label }: { label: string }) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="grid gap-4">
        {["h-target", "h-40", "h-9", "h-target", "h-target", "h-target"].map((height, index) => (
          <div key={index} className="grid gap-2">
            <div className="skeleton h-4 w-20" />
            <div className={`skeleton ${height}`} />
          </div>
        ))}
        <div className="skeleton ml-auto h-target w-40" />
      </div>
    </div>
  );
}

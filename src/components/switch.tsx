import { GlidePill } from "./glide-pill";

type Props<T extends string> = {
  label: string;
  options: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
  /** Narrower on a phone, for options that take much room. */
  compact?: boolean;
};

/** Chooses between a few views of the same place. */
export function Switch<T extends string>({ label, options, value, onChange, compact = false }: Props<T>) {
  return (
    <div role="group" aria-label={label} className={`relative flex rounded-pill border border-line bg-surface p-1 [--pill:var(--color-action)] [--pill-radius:var(--radius-pill)] ${compact ? "min-[22rem]:gap-1" : "gap-1"}`}>
      <GlidePill at={value} />
      {(Object.keys(options) as T[]).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          data-active={value === option || undefined}
          onClick={() => onChange(option)}
          className={`glide-option min-h-9 cursor-pointer text-sm ${compact ? "px-1.5 min-[22rem]:px-2 sm:px-4" : "px-4"} text-muted aria-pressed:font-semibold aria-pressed:text-on-action`}
        >
          {options[option]}
        </button>
      ))}
    </div>
  );
}

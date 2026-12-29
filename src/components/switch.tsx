import { GlidePill } from "./glide-pill";

type Props<T extends string> = {
  label: string;
  options: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
};

/** Chooses between a few views of the same place. */
export function Switch<T extends string>({ label, options, value, onChange }: Props<T>) {
  return (
    <div role="group" aria-label={label} className="relative flex gap-1 rounded-control border border-line p-1 [--pill:var(--color-accent)]">
      <GlidePill at={value} />
      {(Object.keys(options) as T[]).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          data-active={value === option || undefined}
          onClick={() => onChange(option)}
          className="glide-option min-h-9 cursor-pointer rounded-control px-4 text-sm text-muted aria-pressed:font-semibold aria-pressed:text-on-accent"
        >
          {options[option]}
        </button>
      ))}
    </div>
  );
}

type Props<T extends string> = {
  label: string;
  options: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
};

/** Chooses between a few views of the same place. */
export function Switch<T extends string>({ label, options, value, onChange }: Props<T>) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-control border border-line p-1">
      {(Object.keys(options) as T[]).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className="min-h-9 cursor-pointer rounded-control px-4 text-sm text-muted aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-on-accent"
        >
          {options[option]}
        </button>
      ))}
    </div>
  );
}

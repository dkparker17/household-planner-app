const STYLES = {
  primary: "bg-accent px-4 text-on-accent hover:opacity-90",
  secondary: "border border-line bg-surface px-4 hover:bg-accent-soft",
  icon: "grid w-target shrink-0 place-items-center border border-line bg-surface hover:bg-accent-soft",
  danger: "px-3 text-danger hover:bg-danger-soft",
};

type Props = React.ComponentProps<"button"> & {
  look?: keyof typeof STYLES;
  /** Waiting for an answer. The button can't be pressed and shows its own progress. */
  busy?: boolean;
  /** Turn off where the button already shows a bar of its own. */
  showProgress?: boolean;
};

export function Button({
  look = "secondary",
  type = "button",
  className = "",
  busy = false,
  showProgress = true,
  disabled,
  children,
  ...props
}: Props) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`relative min-h-target cursor-pointer overflow-hidden rounded-control font-medium whitespace-nowrap transition-transform duration-(--motion-quick) motion-safe:active:scale-97 disabled:cursor-default ${busy ? "" : "disabled:opacity-50"} ${STYLES[look]} ${className}`}
      {...props}
    >
      {busy && showProgress && <span aria-hidden="true" className="button-progress" />}
      {children}
    </button>
  );
}

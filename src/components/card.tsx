import { Icon } from "./icon";

type Props = {
  title: string;
  /** How many are open. */
  count?: number;
  /** For what is late: the heading is red, with a warning sign. */
  icon?: "warn";
  /** A button at the end of the heading. */
  action?: React.ReactNode;
  children?: React.ReactNode;
};

/** A panel with a heading. A list in it runs from edge to edge. */
export function Card({ title, count, icon, action, children }: Props) {
  return (
    <section aria-label={title} className="panel card min-w-0">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3">
        <h2 className={`flex items-center gap-2 font-semibold ${icon ? "text-danger" : ""}`}>
          {icon && <Icon name={icon} className="size-5" />}
          {title}
        </h2>
        {action}
        {!!count && <span className="text-sm text-muted">{count}</span>}
      </div>
      {children}
    </section>
  );
}

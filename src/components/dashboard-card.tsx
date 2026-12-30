import Link from "next/link";
import type { DashboardSummary, Progress } from "@/server/data";
import { useFresh } from "@/lib/use-fresh";
import { IconTile } from "./icon";
import { ItemDetails, Pulse } from "./item-details";
import { Row } from "./row";

/** How many tasks are done, in words and as a bar. */
export function ProgressBar({ progress: { done, total }, label = "" }: { progress: Progress; label?: string }) {
  if (total === 0) return <p className="text-sm text-muted">{label}No tasks yet</p>;
  return (
    <div className="grid gap-1.5">
      <p className="text-sm text-muted">
        {label}
        {done} of {total} {total === 1 ? "task" : "tasks"} done
      </p>
      {/* The words above say the same. */}
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-pill bg-line">
        <div
          className="h-full origin-left rounded-pill bg-action transition-transform duration-(--motion-base) motion-reduce:transition-none"
          style={{ transform: `scaleX(${done / total})` }}
        />
      </div>
    </div>
  );
}

/** A pinned dashboard on Today: its name and how far along it is. */
export function PinnedRow({ dashboard }: { dashboard: DashboardSummary }) {
  return (
    <li className="relative flex items-center gap-3 border-line p-4 not-last:border-b hover:bg-soft">
      <IconTile icon={dashboard.icon} />
      <div className="grid min-w-0 flex-1 gap-1">
        <Link href={`/dashboards/${dashboard.id}`} className="w-fit font-medium wrap-anywhere after:absolute after:inset-0">
          {dashboard.title}
        </Link>
        <ProgressBar progress={dashboard.progress.all} />
      </div>
    </li>
  );
}

type Props = {
  dashboard: DashboardSummary;
  /** How many dashboards are directly in it. */
  inside: number;
  /** It has text on this device that isn't saved. */
  unsaved?: boolean;
  fresh: boolean;
  onSeen: () => void;
  /** Goes there itself, for example to ask about unsaved changes first. */
  onVisit?: () => void;
};

/** One dashboard in a list. Its progress counts everything inside it. */
export function DashboardCard({ dashboard, inside, unsaved = false, fresh, onSeen, onVisit }: Props) {
  return (
    <Row item={dashboard} className="relative isolate flex gap-3 border-line p-4 not-last:border-b hover:bg-soft">
      {fresh && <Pulse key={dashboard.version} onSeen={onSeen} />}
      <IconTile icon={dashboard.icon} />
      <div className="grid min-w-0 flex-1 gap-1">
        <Link
          href={`/dashboards/${dashboard.id}`}
          onClick={(event) => {
            // Opening it in a new tab leaves this page as it is.
            if (!onVisit || event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            onVisit();
          }}
          // Stretched over the whole row, so any part of it opens the dashboard.
          className="w-fit font-medium wrap-anywhere after:absolute after:inset-0"
        >
          {dashboard.title}
        </Link>
        {dashboard.goal && <p className="line-clamp-2 text-sm text-muted wrap-anywhere">{dashboard.goal}</p>}
        <ProgressBar progress={dashboard.progress.all} />
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          {unsaved && <span className="font-semibold text-action">Unsaved text on this device</span>}
          {inside > 0 && <span>{inside === 1 ? "1 sub-dashboard" : `${inside} sub-dashboards`}</span>}
          <ItemDetails visibility={dashboard.visibility} hasPage={false} tagIds={dashboard.tagIds} />
        </p>
      </div>
    </Row>
  );
}

type CardsProps = {
  dashboards: DashboardSummary[];
  /** Every dashboard, to count what is in each. */
  list: DashboardSummary[];
  onVisit: (dashboard: DashboardSummary) => void;
};

/** The sub-dashboards of one dashboard. */
export function DashboardCards({ dashboards, list, onVisit }: CardsProps) {
  const [fresh, seen] = useFresh(dashboards);
  return (
    <ul className="panel overflow-hidden">
      {dashboards.map((each) => (
        <DashboardCard
          key={each.id}
          dashboard={each}
          inside={list.filter((other) => other.parentId === each.id).length}
          fresh={fresh.includes(each.id)}
          onSeen={() => seen(each.id)}
          onVisit={() => onVisit(each)}
        />
      ))}
    </ul>
  );
}

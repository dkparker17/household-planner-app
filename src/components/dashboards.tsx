"use client";

import type { DashboardSummary } from "@/server/data";
import { topLevel } from "@/lib/dashboards";
import { hasAnyTag } from "@/lib/today";
import { useDashboardList } from "@/lib/use-dashboards";
import { useFresh } from "@/lib/use-fresh";
import { useUnsaved } from "@/lib/use-unsaved";
import { AddFirst } from "./add-first";
import { DashboardCard } from "./dashboard-card";
import { EmptyState, LoadProblem } from "./screen";
import { TagBar, useChosenTags } from "./tag-bar";

/** The dashboards this person may see. Inner ones are found in the one they are in. */
export function Dashboards({ initialDashboards }: { initialDashboards: DashboardSummary[] }) {
  const { data, error } = useDashboardList(initialDashboards);
  const all = data ?? initialDashboards;
  const [filter, setFilter] = useChosenTags();
  const [fresh, seen] = useFresh(all);
  const unsaved = useUnsaved("dashboard");

  // With a filter, each match shows wherever it is.
  const filtered = filter.length > 0;
  const shown = filtered ? all.filter((dashboard) => hasAnyTag(dashboard, filter)) : topLevel(all);
  const pinned = filtered ? [] : all.filter((dashboard) => dashboard.pinned);
  const cards = (list: DashboardSummary[]) => (
    <ul className="panel overflow-hidden">
      {list.map((dashboard) => (
        <DashboardCard
          key={dashboard.id}
          dashboard={dashboard}
          inside={all.filter((other) => other.parentId === dashboard.id).length}
          unsaved={unsaved.includes(dashboard.id)}
          fresh={fresh.includes(dashboard.id)}
          onSeen={() => seen(dashboard.id)}
        />
      ))}
    </ul>
  );

  return (
    <div className="arrive">
      <TagBar chosen={filter} onChange={setFilter} />
      {error && <LoadProblem error={error} />}
      {/* A computer has these beside every screen. A phone's tabs have no room for them. */}
      {pinned.length > 0 && (
        <section aria-label="Pinned" className="mb-section lg:hidden">
          <h2 className="mb-2 font-semibold">Pinned</h2>
          {cards(pinned)}
        </section>
      )}
      <section aria-label="All dashboards">
        {pinned.length > 0 && <h2 className="mb-2 font-semibold lg:hidden">All dashboards</h2>}
        {shown.length > 0 ? (
          cards(shown)
        ) : filtered ? (
          <EmptyState>No dashboards with those tags.</EmptyState>
        ) : (
          <AddFirst kind="dashboard">No dashboards yet. One keeps a goal’s tasks, events and notes in one place.</AddFirst>
        )}
      </section>
    </div>
  );
}

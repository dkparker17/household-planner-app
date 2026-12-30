"use client";

import { useState } from "react";
import type { DashboardSummary } from "@/server/data";
import { asTree, withInside } from "@/lib/dashboards";
import { useDashboards } from "@/lib/use-dashboards";
import { Field } from "./task-fields";

type Visibility = DashboardSummary["visibility"];
/** Tasks and events have a `dashboardId`. A dashboard has a `parentId`. */
type Key = "dashboardId" | "parentId";
type Draft<K extends Key> = { visibility: Visibility } & { [Name in K]: string | null };

/**
 * Something shared can't be in a private dashboard, so sharing it takes it out, and says so before
 * anything is saved. Making it private again before saving puts it back.
 */
export function useHome<K extends Key, D extends Draft<K>>(key: K, draft: D, set: (values: Partial<D>) => void) {
  const { data: dashboards } = useDashboards();
  const [takenOutOf, setTakenOutOf] = useState<DashboardSummary | null>(null);
  const place = (id: string | null) => ({ [key]: id }) as Partial<D>;

  function change(values: Partial<D>) {
    const home = dashboards?.find(({ id }) => id === draft[key]);
    if (key in values) setTakenOutOf(null);
    else if (values.visibility === "shared" && home?.visibility === "private") {
      setTakenOutOf(home);
      return set({ ...values, ...place(null) });
    } else if (values.visibility === "private" && takenOutOf) {
      setTakenOutOf(null);
      return set({ ...values, ...place(takenOutOf.id) });
    }
    set(values);
  }
  return { set: change, takenOutOf };
}

type Props = {
  label?: string;
  value: string | null;
  onChange: (id: string | null) => void;
  /** Whether what is being placed is shared, which rules out private dashboards. */
  visibility: Visibility;
  takenOutOf?: DashboardSummary | null;
  /** The dashboard being placed, which can't go inside itself. */
  self?: string;
};

/** Chooses the one dashboard something is in. Not shown until there is one to choose. */
export function DashboardField({ label = "Dashboard", value, onChange, visibility, takenOutOf, self }: Props) {
  const { data: dashboards, isError } = useDashboards();
  const own = self && dashboards ? withInside(dashboards, self) : new Set<string>();
  const choices = asTree(dashboards ?? []).filter(({ dashboard }) => !own.has(dashboard.id));
  const known = value === null || choices.some(({ dashboard }) => dashboard.id === value);
  if (value === null && choices.length === 0) return null;
  const tooPrivate = (dashboard: DashboardSummary) => visibility === "shared" && dashboard.visibility === "private";
  return (
    <div className="min-w-0">
      <Field label={label}>
        {(id) => (
          <select id={id} className="field" value={value ?? ""} onChange={(event) => onChange(event.target.value || null)}>
            <option value="">None</option>
            {!known && <option value={value}>{dashboards ? "Unavailable" : isError ? "Couldn’t be loaded" : "Loading…"}</option>}
            {choices.map(({ dashboard, depth }) => (
              <option key={dashboard.id} value={dashboard.id} disabled={tooPrivate(dashboard)}>
                {/* Lists of options can't be indented any other way. */}
                {"\u00a0\u00a0\u00a0".repeat(depth)}
                {dashboard.title}
                {tooPrivate(dashboard) ? " (only for private items)" : dashboard.visibility === "private" ? " (private)" : ""}
              </option>
            ))}
          </select>
        )}
      </Field>
      <p role="status" className="mt-1 text-sm text-muted empty:hidden wrap-anywhere">
        {takenOutOf && value === null && `Sharing this takes it out of “${takenOutOf.title}”, which is private.`}
      </p>
    </div>
  );
}

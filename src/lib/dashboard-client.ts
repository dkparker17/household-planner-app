import type {
  Contents,
  Dashboard,
  DashboardChanges,
  DashboardRefusal,
  DashboardSummary,
  NewDashboard,
  Tag,
} from "@/server/data";
import { type AnyTime, explain, send, type SignedOut } from "./task-client";

type One = { dashboard: Dashboard };

export const dashboardClient = {
  /** Tags come too, so one request every few seconds keeps both up to date. */
  list: () => send<{ dashboards: DashboardSummary[]; tags: Tag[] }, SignedOut>("GET", "/dashboards"),
  get: (id: string) => send<One, DashboardRefusal>("GET", `/dashboards/${id}`),
  /** With `inside`, also the tasks and events of every dashboard within it. */
  contents: (id: string, inside: boolean) =>
    send<Contents, { ok: false; reason: "invalid" | "not_found" }>("GET", `/dashboards/${id}/contents${inside ? "?inside=all" : ""}`),
  create: (dashboard: NewDashboard) => send<One, DashboardRefusal>("POST", "/dashboards", dashboard),
  /** `takeOut` says the person was told that shared items will be taken out. */
  update: (id: string, version: number, changes: DashboardChanges, takeOut?: boolean) =>
    send<One, DashboardRefusal>("PATCH", `/dashboards/${id}`, { version, changes, takeOut }),
  remove: (id: string) => send<One, DashboardRefusal>("DELETE", `/dashboards/${id}`, {}),
  pin: (id: string, pinned: boolean) =>
    send<object, { ok: false; reason: "invalid" | "not_found" }>("PUT", `/dashboards/${id}/pin`, { pinned }),
  restore: (id: string, version: number) => send<One, DashboardRefusal>("POST", `/dashboards/${id}/undo`, { version }),
};

const OWN_WORDS: Partial<Record<DashboardRefusal["reason"], string>> = {
  not_found: "This dashboard is unavailable.",
  conflict: "This dashboard has changed since you last saw it.",
  page_too_long: "This text is too long to save. The limit is 100,000 characters, or 2,000 lines.",
  unknown_block: "Part of this text has been removed since. Open the dashboard again.",
  owner_only: "Only the person who added this dashboard can change who sees it.",
  private_dashboard: "A shared dashboard can’t be inside a private one. Take it out first, or keep it private.",
  takes_out_shared: "Making this private takes its shared items out.",
};
export const explainDashboard = (refusal: DashboardRefusal | AnyTime) =>
  OWN_WORDS[refusal.reason as keyof typeof OWN_WORDS] ?? explain(refusal as Parameters<typeof explain>[0]);

/** The parts of a dashboard a person can edit. */
export type DashboardDraft = Pick<Dashboard, "title" | "icon" | "goal" | "page" | "visibility" | "tagIds" | "parentId">;
export const toDashboardDraft = ({ title, icon, goal, page, visibility, tagIds, parentId }: Dashboard): DashboardDraft => ({
  title,
  icon,
  goal,
  page,
  visibility,
  tagIds,
  parentId,
});

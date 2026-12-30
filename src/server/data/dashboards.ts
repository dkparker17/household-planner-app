import "server-only";
import { and, count, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { DASHBOARD_ICONS } from "../../lib/dashboard-icons";
import { dashboards, dashboardPins, dashboardTags, events as eventTable, tasks } from "../db/schema";
import { inOrder } from "../db/in-order";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
import { FROM_USER, type Origin, type Tx } from "./activity";
import { eventStore, listEventsIn, type EventSummary } from "./events";
import {
  checkOwner,
  checkTags,
  homeField,
  itemFields,
  itemStore,
  onlyGiven,
  refuseInput,
  toItemPage,
  withEdits,
  type ItemPage,
  type ItemRefusal,
  type PlaceRefusal,
  type Tagged,
} from "./items";
import { checkPlace, homeOf, lockPlaces, readPlaces, type Places } from "./places";
import { listTasksIn, taskStore, type TaskSummary } from "./tasks";
import type { Viewer } from "./viewer";

// A page that tasks, events and other dashboards can be placed in. The rules for places are in `places.ts`.

type Row = typeof dashboards.$inferSelect;

/** What leaves the server. `title` is its name on screen. */
export type Dashboard = Pick<Row, "id" | "ownerId" | "visibility" | "title" | "icon" | "goal" | "version"> &
  ItemPage & {
    tagIds: string[];
    updatedAt: string;
    /** The dashboard it is in, if there is one that the viewer can open. */
    parentId: string | null;
  };

/** Tasks, counting only the ones the viewer may see. So two people can see different numbers. */
export type Progress = { done: number; total: number };
/** A dashboard in a list. `all` also counts the tasks in every dashboard inside it. */
export type DashboardSummary = Omit<Dashboard, keyof ItemPage> & {
  progress: { own: Progress; all: Progress };
  /** By the viewer. Nobody else can tell. */
  pinned: boolean;
};

export type DashboardRefusal =
  | ItemRefusal<Dashboard>
  | PlaceRefusal
  /** Making it private takes these shared items out. Ask first, then send `takeOut`. */
  | { ok: false; reason: "takes_out_shared"; count: number };
export type DashboardResult = { ok: true; dashboard: Dashboard } | DashboardRefusal;

const { edits, ...shared } = itemFields;
const fields = {
  ...shared,
  icon: z.enum(DASHBOARD_ICONS),
  goal: z
    .string()
    .trim()
    .max(500)
    .refine((text) => !text.includes("\0")),
  parentId: homeField,
};
// Strict, so a caller that sends an owner or household is refused rather than ignored.
const newDashboard = z.strictObject({
  ...fields,
  page: fields.page.prefault([]),
  icon: fields.icon.default("board"),
  goal: fields.goal.default(""),
  tagIds: fields.tagIds.default([]),
  parentId: fields.parentId.default(null),
});
const dashboardChanges = z.strictObject({ ...fields, edits }).partial().transform(onlyGiven);
const dashboardId = z.uuid().toLowerCase();

export type NewDashboard = z.input<typeof newDashboard>;
export type DashboardChanges = z.input<typeof dashboardChanges>;

const tagIdsColumn = sql<string[]>`(
  select coalesce(json_agg(tag_id order by tag_id), '[]'::json) from dashboard_tags where dashboard_id = "dashboards"."id"
)`;

function toDashboard(row: Tagged<Row>): Dashboard {
  const { id, ownerId, visibility, title, icon, goal, version, tagIds, home = null } = row;
  const updatedAt = row.updatedAt.toISOString();
  return { id, ownerId, visibility, title, icon, goal, ...toItemPage(row, ""), version, tagIds, updatedAt, parentId: home };
}

export const dashboardStore = itemStore<Row, Dashboard>({
  type: "dashboard",
  table: dashboards,
  tagPairs: { table: dashboardTags, itemKey: "dashboardId" },
  fields: ["title", "icon", "goal", "blocks", "blocksFormat", "blocksText", "parentId"],
  home: "parentId",
  toItem: toDashboard,
});
/** Everything that can be in a dashboard, in the order it is always locked. */
const STORES = [taskStore, eventStore, dashboardStore] as const;

const add = (a: Progress, b: Progress): Progress => ({ done: a.done + b.done, total: a.total + b.total });

/** Every dashboard the viewer may see, by name, with where it is and how far along its tasks are. */
export async function listDashboards(db: Database, viewer: Viewer): Promise<DashboardSummary[]> {
  const { blocks: _blocks, blocksText: _text, blocksFormat: _format, ...columns } = getTableColumns(dashboards);
  const [rows, places, counts, pins] = await inOrder([
    () => db
      .select({ ...columns, tagIds: tagIdsColumn })
      .from(dashboards)
      .where(and(accessibleTo(viewer, dashboards), isNull(dashboards.deletedAt)))
      .orderBy(sql`lower(${dashboards.title})`, dashboards.id),
    () => readPlaces(db, viewer),
    () => db
      .select({ id: tasks.dashboardId, total: count(), done: count(tasks.completedAt) })
      .from(tasks)
      .where(and(accessibleTo(viewer, tasks), isNull(tasks.deletedAt)))
      .groupBy(tasks.dashboardId),
    () => db.select({ id: dashboardPins.dashboardId }).from(dashboardPins).where(eq(dashboardPins.userId, viewer.userId)),
  ]);
  const list = rows.map((row) => {
    const { id, ownerId, visibility, title, icon, goal, version, tagIds } = row;
    const { done = 0, total = 0 } = counts.find((each) => each.id === id) ?? {};
    const updatedAt = row.updatedAt.toISOString();
    const parentId = homeOf(places, "parentId", row.parentId);
    const pinned = pins.some((pin) => pin.id === id);
    return { id, ownerId, visibility, title, icon, goal, version, tagIds, updatedAt, parentId, pinned, own: { done, total } };
  });
  return list.map(({ own, ...dashboard }) => {
    const inside = idsInside(list, dashboard.id);
    const all = list.filter((each) => inside.has(each.id)).reduce((sum, each) => add(sum, each.own), { done: 0, total: 0 });
    return { ...dashboard, progress: { own, all } };
  });
}

/** This dashboard and every one inside it, however deep. */
function idsInside(list: Pick<Dashboard, "id" | "parentId">[], id: string): Set<string> {
  const found = new Set([id]);
  for (const at of found) {
    for (const each of list) if (each.parentId === at) found.add(each.id); // A set also visits what is added on the way.
  }
  return found;
}

/** One dashboard with its page, for opening it. */
export async function getDashboard(db: Database, viewer: Viewer, id: string): Promise<DashboardResult> {
  if (!dashboardId.safeParse(id).success) return { ok: false, reason: "invalid" };
  const [[row], places] = await inOrder([
    () => db
      .select({ ...getTableColumns(dashboards), tagIds: tagIdsColumn })
      .from(dashboards)
      .where(and(eq(dashboards.id, id), accessibleTo(viewer, dashboards), isNull(dashboards.deletedAt))),
    () => readPlaces(db, viewer),
  ]);
  if (!row) return { ok: false, reason: "not_found" };
  return { ok: true, dashboard: toDashboard({ ...row, home: homeOf(places, "parentId", row.parentId) }) };
}

/** A repeating event is listed once, as a whole. */
export type Contents = { tasks: TaskSummary[]; events: EventSummary[]; dashboards: DashboardSummary[] };

/**
 * What is in a dashboard, for this viewer. With `inside`, the tasks and events of every dashboard
 * within it too. `dashboards` are always only the ones directly in it.
 */
export async function listContents(
  db: Database,
  viewer: Viewer,
  id: string,
  { inside = false }: { inside?: boolean } = {},
): Promise<({ ok: true } & Contents) | { ok: false; reason: "invalid" | "not_found" }> {
  const parsed = z.tuple([dashboardId, z.boolean()]).safeParse([id, inside]);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const [wanted] = parsed.data;
  const list = await listDashboards(db, viewer);
  if (!list.some((each) => each.id === wanted)) return { ok: false, reason: "not_found" };
  const ids = inside ? [...idsInside(list, wanted)] : [wanted];
  const [taskList, eventList] = await inOrder([() => listTasksIn(db, viewer, ids), () => listEventsIn(db, viewer, ids)]);
  return { ok: true, tasks: taskList, events: eventList, dashboards: list.filter((each) => each.parentId === wanted) };
}

/** Pins a dashboard for the viewer alone, or takes the pin off. Doing it twice changes nothing. */
export async function pinDashboard(
  db: Database,
  viewer: Viewer,
  id: string,
  pinned: boolean,
): Promise<{ ok: true } | { ok: false; reason: "invalid" | "not_found" }> {
  const parsed = z.tuple([dashboardId, z.boolean()]).safeParse([id, pinned]);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const [wanted] = parsed.data;
  const [found] = await db
    .select({ id: dashboards.id })
    .from(dashboards)
    .where(and(eq(dashboards.id, wanted), accessibleTo(viewer, dashboards), isNull(dashboards.deletedAt)));
  if (!found) return { ok: false, reason: "not_found" };
  const { householdId, userId } = viewer;
  if (pinned) await db.insert(dashboardPins).values({ householdId, userId, dashboardId: wanted }).onConflictDoNothing();
  else await db.delete(dashboardPins).where(and(eq(dashboardPins.userId, userId), eq(dashboardPins.dashboardId, wanted)));
  return { ok: true };
}

export async function createDashboard(
  db: Database,
  viewer: Viewer,
  input: NewDashboard,
  origin: Origin = FROM_USER,
): Promise<DashboardResult> {
  const parsed = newDashboard.safeParse(input);
  if (!parsed.success) return refuseInput(parsed.error);
  const { tagIds, page, ...values } = parsed.data;
  return db.transaction(async (tx): Promise<DashboardResult> => {
    if (values.parentId) await lockPlaces(tx, viewer);
    const place = await checkPlace(tx, viewer, "parentId", values, true);
    const refusal = (place.ok ? null : place) ?? (await checkTags(tx, viewer, tagIds));
    if (refusal) return refusal;
    return { ok: true, dashboard: await dashboardStore.insert(tx, { ...values, ...page }, tagIds, { viewer, origin }) };
  });
}

/** How many shared items show in it. Hidden ones aren't counted, or the number would give them away. */
async function countShared(tx: Tx, viewer: Viewer, id: string, places: Places): Promise<number> {
  const inIt = (table: typeof tasks | typeof eventTable) =>
    tx
      .select({ total: count() })
      .from(table)
      .where(and(eq(table.dashboardId, id), eq(table.visibility, "shared"), accessibleTo(viewer, table), isNull(table.deletedAt)));
  const [[one], [two]] = [await inIt(tasks), await inIt(eventTable)];
  const subs = [...places.values()].filter(
    (place) => !place.deletedAt && place.visibility === "shared" && homeOf(places, "parentId", place.parentId) === id,
  );
  return one.total + two.total + subs.length;
}

/**
 * Edits a dashboard, including where it is and whether it is shared. Making it private takes its
 * shared items out, which needs `takeOut`, so nobody does that without being told.
 */
export async function updateDashboard(
  db: Database,
  viewer: Viewer,
  id: string,
  seenVersion: number,
  input: DashboardChanges,
  origin: Origin = FROM_USER,
  { takeOut = false }: { takeOut?: boolean } = {},
): Promise<DashboardResult> {
  const parsed = z.tuple([dashboardChanges, z.boolean(), dashboardId]).safeParse([input, takeOut, id]);
  if (!parsed.success) return refuseInput(parsed.error);
  const [given, mayTakeOut, ownId] = parsed.data;
  const places = "parentId" in given || "visibility" in given;
  return db.transaction(async (tx): Promise<DashboardResult> => {
    if (given.visibility === "private") {
      // Locked before the dashboard, in the same order as everywhere else.
      await lockPlaces(tx, viewer);
      for (const store of STORES) {
        const inside = await store.idsIn(tx, [ownId]);
        await store.lockAll(tx, viewer, store.type === "dashboard" ? [...inside, ownId] : inside);
      }
    }
    return dashboardStore.withLocked(tx, viewer, ownId, { seen: { version: seenVersion }, places }, async (tx, row): Promise<DashboardResult> => {
      const edited = withEdits(given, row.blocks);
      if (!edited.ok) return edited;
      const { page, ...rest } = edited.changes;
      const changes = { ...rest, ...page };
      const next = { ...row, ...changes };
      const before = { visibility: row.visibility, home: row.home ?? null };
      const place = await checkPlace(tx, viewer, "parentId", next, "parentId" in changes, before);
      const refusal = checkOwner(viewer, row, next) ?? (place.ok ? null : place) ?? (await checkTags(tx, viewer, changes.tagIds));
      if (refusal) return refusal;

      const hiding = row.visibility === "shared" && next.visibility === "private";
      if (hiding && !mayTakeOut) {
        const count = await countShared(tx, viewer, row.id, await readPlaces(tx, viewer));
        if (count > 0) return { ok: false, reason: "takes_out_shared", count };
      }
      const by = { viewer, origin, action: "update" } as const;
      const dashboard = await dashboardStore.save(tx, row, { ...changes, ...(place.ok && place.changes) }, by);
      if (hiding) for (const store of STORES) await store.takeOutShared(tx, row.id, by);
      return { ok: true, dashboard };
    });
  });
}

/**
 * Hides the dashboard, and changes nothing that is in it. Its tasks and events are then in none, and
 * its dashboards count as in the next one up, until it is brought back.
 */
export async function deleteDashboard(
  db: Database,
  viewer: Viewer,
  id: string,
  origin: Origin = FROM_USER,
): Promise<DashboardResult> {
  return dashboardStore.withLocked(db, viewer, id, { places: true }, async (tx, row): Promise<DashboardResult> => {
    const by = { viewer, origin, action: "delete" } as const;
    return { ok: true, dashboard: await dashboardStore.save(tx, row, { deletedAt: new Date() }, by) };
  });
}

/** Undoes a deletion, given the version it returned. Whatever wasn't moved since is in it again. */
export async function restoreDashboard(db: Database, viewer: Viewer, id: string, seenVersion: number): Promise<DashboardResult> {
  const expected = { seen: { version: seenVersion }, state: "deleted", places: true } as const;
  return dashboardStore.withLocked(db, viewer, id, expected, async (tx, row): Promise<DashboardResult> => {
    const by = { viewer, origin: FROM_USER, action: "restore" } as const;
    return { ok: true, dashboard: await dashboardStore.save(tx, row, { deletedAt: null }, by) };
  });
}

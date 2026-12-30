import "server-only";
import { liveIn, isLive } from "../../lib/live-blocks";
import type { Block, BlockEdit } from "../../lib/page";
import type { DashboardPlan, DashboardRework, HeldPlan, HeldRework, PlanPlace } from "../db/schema";
import type { Database } from "../db/types";
import type { Origin, Tx } from "./activity";
import { createDashboard, dashboardStore, updateDashboard, type DashboardChanges } from "./dashboards";
import { createEvent, deleteEvent, eventStore, updateEvent, type EventChanges } from "./events";
import { lockPlaces } from "./places";
import { findOrCreateTag } from "./tags";
import { createTask, deleteTask, taskStore, updateTask, type TaskChanges } from "./tasks";
import type { Viewer } from "./viewer";

// A whole dashboard Claude drafted, or a set of changes to a saved one. Nothing in a draft is saved
// until the person approves it, and then all of it is, through the same functions as the screens.

export type { DashboardPlan, DashboardRework, HeldPlan, HeldRework, PlanPlace } from "../db/schema";
export type AnyPlan = HeldPlan | HeldRework;
export const isPlan = <Change extends { action: string }>(change: Change): change is Extract<Change, AnyPlan> =>
  change.action === "build" || change.action === "rework";

export const MAX_DASHBOARDS = 10;
/** Tasks and events together. Every one has to be read before approving. */
export const MAX_ITEMS = 60;

/** `title` is the new item that was refused, and `id` the saved one. */
type Refused = { ok: false; reason: string; title?: string; id?: string };
type Built = { ok: true } | Refused;

/** In a draft, a live block names its tag. A saved one holds the tag's ID. */
const withTagIds = (page: Block[], idOf: (name: string) => string): Block[] =>
  page.map((block) =>
    isLive(block) && "tag" in block.props && block.props.tag
      ? ({ ...block, props: { ...block.props, tag: idOf(block.props.tag) } } as Block)
      : block,
  );
const tagsOnPage = (page: Block[]) => liveIn(page).flatMap(({ props }) => ("tag" in props && props.tag ? [props.tag] : []));

/** Every tag name the draft uses, once each. */
export function planTags(plan: DashboardPlan | DashboardRework): string[] {
  const { dashboards, tasks, events } = plan;
  const changes = "changed" in plan ? plan.changed.map((each) => each.changes as { tags?: string[]; edits?: BlockEdit[] }) : [];
  const names = [
    ...[...dashboards, ...tasks, ...events].flatMap(({ tags }) => tags),
    ...dashboards.flatMap(({ page }) => tagsOnPage(page)),
    ...changes.flatMap(({ tags = [], edits = [] }) => [...tags, ...edits.flatMap(({ blocks }) => tagsOnPage(blocks))]),
  ];
  return names.filter((name, i) => names.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === i);
}

/** A new dashboard has the same shape as changes to one, except that nothing in it exists yet. */
function asRework(plan: DashboardPlan): Omit<DashboardRework, "id"> {
  const { visibility } = plan;
  const each = <Item extends object>(items: Item[]) => items.map((item) => ({ ...item, visibility }));
  // Only the main one is in none, and `build` knows that by its position.
  const dashboards = each(plan.dashboards).map(({ inside, ...rest }) => ({ ...rest, inside: inside ?? -1 }));
  return { dashboards, tasks: each(plan.tasks), events: each(plan.events), changed: [], deleted: [] };
}

async function build(tx: Tx, viewer: Viewer, held: AnyPlan, origin: Origin): Promise<Built> {
  const plan = held.action === "build" ? asRework(held.plan) : held.plan;
  await lockPlaces(tx, viewer);
  const versions = new Map<string, number>();
  if (held.action === "rework") {
    // Everything it touches, locked in the same order as everywhere else.
    const touched = [...held.plan.changed, ...held.plan.deleted];
    for (const store of [taskStore, eventStore, dashboardStore]) {
      const ids = touched.flatMap(({ type, id }) => (type === store.type ? [id] : []));
      const rows = await store.lockAll(tx, viewer, store.type === "dashboard" ? [...ids, held.plan.id] : ids);
      for (const row of rows) if (!row.deletedAt) versions.set(row.id, row.version);
    }
    if (!versions.has(held.plan.id)) return { ok: false, reason: "not_found", id: held.plan.id };
  }

  const tagIds = new Map<string, string>();
  for (const name of planTags(held.plan)) {
    const found = await findOrCreateTag(tx, viewer, name);
    if (!found.ok) return { ok: false, reason: found.reason, title: name };
    tagIds.set(name.toLowerCase(), found.tag.id);
  }
  const idOf = (name: string) => tagIds.get(name.toLowerCase())!;

  const made: string[] = [];
  const at = (place: PlanPlace) => (typeof place === "string" ? place : (made[place] ?? null));
  for (const { inside, tags, page, ...rest } of plan.dashboards) {
    // One that is inside another new one always comes after it.
    const values = { ...rest, parentId: at(inside), page: withTagIds(page, idOf), tagIds: tags.map(idOf) };
    const result = await createDashboard(tx, viewer, values, origin);
    if (!result.ok) return { ok: false, reason: result.reason, title: rest.title };
    made.push(result.dashboard.id);
  }
  for (const { inside, tags, ...task } of plan.tasks) {
    const result = await createTask(tx, viewer, { ...task, dashboardId: at(inside), tagIds: tags.map(idOf) }, origin);
    if (!result.ok) return { ok: false, reason: result.reason, title: task.title };
  }
  for (const { inside, tags, ...event } of plan.events) {
    const result = await createEvent(tx, viewer, { ...event, dashboardId: at(inside), tagIds: tags.map(idOf) }, origin);
    if (!result.ok) return { ok: false, reason: result.reason, title: event.title };
  }

  for (const { type, id, version, changes, repeats } of plan.changed) {
    const { tags, inside, edits, ...rest } = changes as { tags?: string[]; inside?: PlanPlace | null; edits?: BlockEdit[] };
    const values = {
      ...rest,
      ...(tags && { tagIds: tags.map(idOf) }),
      ...(edits && { edits: edits.map((edit) => ({ ...edit, blocks: withTagIds(edit.blocks, idOf) })) }),
      ...(inside !== undefined && { [type === "dashboard" ? "parentId" : "dashboardId"]: inside === null ? null : at(inside) }),
    };
    const result =
      type === "task"
        ? await updateTask(tx, viewer, id, version, values as TaskChanges, origin)
        : type === "event"
          ? await updateEvent(tx, viewer, id, version, values as EventChanges, origin, repeats && { scope: "all" })
          : await updateDashboard(tx, viewer, id, version, values as DashboardChanges, origin);
    if (!result.ok) return { ok: false, reason: result.reason, id };
  }
  for (const { type, id, version, repeats } of plan.deleted) {
    // Deleting on screen doesn't ask for a version. Here the person approved deleting what the card named.
    if (versions.has(id) && versions.get(id) !== version) return { ok: false, reason: "conflict", id };
    const result = await (type === "task" ? deleteTask(tx, viewer, id, origin) : deleteEvent(tx, viewer, id, origin, repeats && { scope: "all" }));
    if (!result.ok) return { ok: false, reason: result.reason, id };
  }
  return { ok: true };
}

/**
 * Saves everything in a draft, or nothing. A rehearsal takes it back, so a draft that breaks a
 * rule is refused while Claude can still fix it, and not when the button is pressed.
 */
export async function applyPlan(
  db: Database,
  viewer: Viewer,
  held: AnyPlan,
  origin: Origin,
  { rehearse = false } = {},
): Promise<Built> {
  let result: Built | undefined;
  const takeBack = new Error("take back");
  try {
    await db.transaction(async (tx) => {
      result = await build(tx, viewer, held, origin);
      if (rehearse || !result.ok) throw takeBack;
    });
  } catch (error) {
    if (error !== takeBack) throw error;
  }
  return result!;
}

/** Every saved item a set of changes names, so that the card can show what each is called now. */
export function itemsIn({ plan }: HeldRework): { type: "dashboard" | "task" | "event"; id: string }[] {
  const places = [
    ...[...plan.dashboards, ...plan.tasks, ...plan.events].map(({ inside }) => inside),
    ...plan.changed.map(({ changes }) => changes.inside),
  ];
  const ids = [plan.id, ...places.filter((place) => typeof place === "string")];
  return [...ids.map((id) => ({ type: "dashboard" as const, id })), ...plan.changed, ...plan.deleted];
}

import "server-only";
import { isLive } from "../../lib/live-blocks";
import type { Block } from "../../lib/page";
import type { DashboardPlan, HeldPlan } from "../db/schema";
import type { Database } from "../db/types";
import type { Origin, Tx } from "./activity";
import { createDashboard } from "./dashboards";
import { createEvent } from "./events";
import { lockPlaces } from "./places";
import { findOrCreateTag } from "./tags";
import { createTask } from "./tasks";
import type { Viewer } from "./viewer";

// A whole dashboard Claude drafted, with everything in it. Nothing in a draft is saved as an item
// until the person approves it, and then all of it is, through the same functions as the screens.

export type { DashboardPlan, HeldPlan } from "../db/schema";
export const isPlan = <Change extends object>(change: Change): change is Extract<Change, HeldPlan> =>
  "action" in change && change.action === "build";

export const MAX_DASHBOARDS = 10;
/** Tasks and events together. Every one has to be read before approving. */
export const MAX_ITEMS = 60;

/** `title` is the item that was refused. */
type Built = { ok: true } | { ok: false; reason: string; title: string };

/** In a draft, a live block names its tag. A saved one holds the tag's ID. */
const withTagIds = (page: Block[], idOf: (name: string) => string): Block[] =>
  page.map((block) =>
    isLive(block) && "tag" in block.props && block.props.tag
      ? ({ ...block, props: { ...block.props, tag: idOf(block.props.tag) } } as Block)
      : block,
  );

const tagsIn = ({ dashboards, tasks, events }: DashboardPlan) => [
  ...[...dashboards, ...tasks, ...events].flatMap(({ tags }) => tags),
  ...dashboards.flatMap(({ page }) => page.flatMap((block) => (isLive(block) && "tag" in block.props && block.props.tag ? [block.props.tag] : []))),
];

/** Every tag name the draft uses, once each. */
export function planTags(plan: DashboardPlan): string[] {
  const names = tagsIn(plan);
  return names.filter((name, i) => names.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === i);
}

async function build(tx: Tx, viewer: Viewer, plan: DashboardPlan, origin: Origin): Promise<Built> {
  await lockPlaces(tx, viewer);
  const tagIds = new Map<string, string>();
  for (const name of planTags(plan)) {
    const found = await findOrCreateTag(tx, viewer, name);
    if (!found.ok) return { ok: false, reason: found.reason, title: name };
    tagIds.set(name.toLowerCase(), found.tag.id);
  }
  const idOf = (name: string) => tagIds.get(name.toLowerCase())!;
  const { visibility } = plan;

  const made: string[] = [];
  for (const { title, icon, goal, inside, page, tags } of plan.dashboards) {
    // One that is inside another always comes after it.
    const parentId = inside === null ? null : made[inside];
    const values = { title, icon, goal, visibility, parentId, page: withTagIds(page, idOf), tagIds: tags.map(idOf) };
    const result = await createDashboard(tx, viewer, values, origin);
    if (!result.ok) return { ok: false, reason: result.reason, title };
    made.push(result.dashboard.id);
  }
  for (const { inside, tags, ...task } of plan.tasks) {
    const values = { ...task, visibility, dashboardId: made[inside], tagIds: tags.map(idOf) };
    const result = await createTask(tx, viewer, values, origin);
    if (!result.ok) return { ok: false, reason: result.reason, title: task.title };
  }
  for (const { inside, tags, ...event } of plan.events) {
    const values = { ...event, visibility, dashboardId: made[inside], tagIds: tags.map(idOf) };
    const result = await createEvent(tx, viewer, values, origin);
    if (!result.ok) return { ok: false, reason: result.reason, title: event.title };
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
  plan: DashboardPlan,
  origin: Origin,
  { rehearse = false } = {},
): Promise<Built> {
  let result: Built | undefined;
  const takeBack = new Error("take back");
  try {
    await db.transaction(async (tx) => {
      result = await build(tx, viewer, plan, origin);
      if (rehearse || !result.ok) throw takeBack;
    });
  } catch (error) {
    if (error !== takeBack) throw error;
  }
  return result!;
}

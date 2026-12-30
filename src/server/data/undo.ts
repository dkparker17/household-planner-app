import "server-only";
import type { Database } from "../db/types";
import { dashboardStore, type Dashboard } from "./dashboards";
import { eventStore, type PlannerEvent } from "./events";
import { undoItems, type BatchUndo as ItemBatchUndo } from "./items";
import { undoLinks } from "./links";
import { noteStore, type Note } from "./notes";
import { taskStore, type Task } from "./tasks";
import type { Viewer } from "./viewer";

type AnyItem = Task | PlannerEvent | Note | Dashboard;
export type BatchUndo = ItemBatchUndo<AnyItem>;

/** Undoes everything one chat message changed: items of every type, then links. A new type belongs in this list. */
export async function undoBatch(db: Database, viewer: Viewer, batchId: string): Promise<BatchUndo> {
  return db.transaction(async (tx): Promise<BatchUndo> => {
    const items = await undoItems<AnyItem>(tx, viewer, batchId, [taskStore, eventStore, noteStore, dashboardStore]);
    if (!items.ok && items.reason === "invalid") return items;
    const links = await undoLinks(tx, viewer, batchId);
    if (!items.ok) return links.undone.length + links.skipped.length > 0 ? { ok: true, ...links } : items;
    return {
      ok: true,
      undone: [...items.undone, ...links.undone],
      skipped: [...items.skipped, ...links.skipped],
    };
  });
}

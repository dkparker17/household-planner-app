import "server-only";
import type { Database } from "../db/types";
import { eventStore, type PlannerEvent } from "./events";
import { undoItems, type BatchUndo as ItemBatchUndo } from "./items";
import { taskStore, type Task } from "./tasks";
import type { Viewer } from "./viewer";

export type BatchUndo = ItemBatchUndo<Task | PlannerEvent>;

/** Undoes everything one chat message changed, whatever the item type. A new type belongs in this list. */
export async function undoBatch(db: Database, viewer: Viewer, batchId: string): Promise<BatchUndo> {
  return undoItems<Task | PlannerEvent>(db, viewer, batchId, [taskStore, eventStore]);
}

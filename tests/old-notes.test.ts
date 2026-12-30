import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { convertOldPages } from "@/server/data/convert";
import { createEvent, deleteEvent, getEvent, updateEvent } from "@/server/data/events";
import { createTask, getTask, listTasks, updateTask, type Task } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, eventDates, events, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { toMarkdownText } from "@/server/page/markdown";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";
import { page } from "./helpers/page";

const NONE = { blocks: null, blocksFormat: null, blocksText: null };
const OLD = "# Trip\n\n- [ ] Tickets\n- [ ] Bags";

let db: Database;
let owner: Viewer;
let other: Viewer;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [owner, other] = await addHousehold(db, "Alex Example", "Sam Example");
});

/** A task as it was saved before pages had blocks. */
async function oldTask(text = OLD, visibility: "shared" | "private" = "shared"): Promise<Task> {
  const made = await createTask(db, owner, { title: "Pack", visibility });
  if (!made.ok) throw new Error(made.reason);
  await db.update(tasks).set({ ...NONE, notes: text }).where(eq(tasks.id, made.task.id));
  return open(made.task.id);
}
async function open(id: string, viewer = owner): Promise<Task> {
  const found = await getTask(db, viewer, id);
  if (!found.ok) throw new Error(found.reason);
  return found.task;
}
const row = async (id: string) => (await db.select().from(tasks).where(eq(tasks.id, id)))[0];
const when = { allDay: true, startDate: "2027-01-05", endDate: "2027-01-05" } as const;
const event = { title: "Piano", visibility: "shared", person: "both", when } as const;

it("opens an old note as the same blocks every time, without saving anything", async () => {
  const task = await oldTask();
  expect(toMarkdownText(task.page)).toBe(toMarkdownText(page(OLD)));
  expect(task).toMatchObject({ original: OLD, version: 1 });
  expect(await open(task.id, other)).toEqual(task);
  expect((await listTasks(db, owner))[0].hasPage).toBe(true);
  expect((await row(task.id)).blocks).toBeNull();
});

it("lets one block be changed before the page has been saved as blocks", async () => {
  const task = await oldTask();
  const edits = [{ action: "remove" as const, id: task.page[1].id, blocks: [] }];
  expect(await updateTask(db, owner, task.id, 1, { edits })).toMatchObject({
    ok: true,
    task: { page: [task.page[0], task.page[2]], original: OLD, version: 2 },
  });
  expect(await row(task.id)).toMatchObject({ notes: OLD, blocksText: "Trip\nBags" });
});

it("saves the blocks and keeps the text, the version and the time it was changed", async () => {
  const [task, blank] = [await oldTask(), await oldTask("")];
  const before = await row(task.id);
  expect(await convertOldPages(db, other)).toBe(2);
  expect(await row(task.id)).toEqual({ ...before, blocks: task.page, blocksFormat: 1, blocksText: "Trip\nTickets\nBags" });
  expect(await open(task.id)).toEqual(task);
  expect((await row(blank.id)).blocks).toEqual([]);
  expect(await convertOldPages(db, owner)).toBe(0);
});

it("converts a private note only for its owner, and never another household's", async () => {
  const secret = await oldTask(OLD, "private");
  const [outsider] = await addHousehold(db, "Outsider");
  expect(await convertOldPages(db, other)).toBe(0);
  expect(await convertOldPages(db, outsider)).toBe(0);
  expect((await row(secret.id)).blocks).toBeNull();
  expect(await convertOldPages(db, owner)).toBe(1);
});

it("converts events, also deleted ones, and the notes of a single date", async () => {
  const [made, gone] = [
    await createEvent(db, owner, { ...event, repeats: { every: "week", until: null } }),
    await createEvent(db, owner, event),
  ];
  if (!made.ok || !gone.ok) throw new Error();
  const { id } = made.event;
  const date = "2027-01-12";
  await updateEvent(db, owner, id, 1, { title: "Exam" }, undefined, { scope: "one", date });
  await deleteEvent(db, owner, gone.event.id);
  await db.update(events).set({ ...NONE, page: "Bring music" });
  const one = and(eq(eventDates.eventId, id), eq(eventDates.date, date));
  await db.update(eventDates).set({ changes: { title: "Exam", page: "Bring **money**" } }).where(one);

  const opened = await getEvent(db, owner, id, date);
  expect(opened).toMatchObject({ event: { original: "Bring **money**", version: 2 } });
  expect(await convertOldPages(db, owner)).toBe(3);
  expect(await getEvent(db, owner, id, date)).toEqual(opened);
  expect(await getEvent(db, owner, id, "2027-01-19")).toMatchObject({ event: { original: "Bring music", title: "Piano" } });
  expect(await db.select().from(eventDates).where(one)).toMatchObject([{ changes: { page: { blocksText: "Bring money" } } }]);
  expect(await convertOldPages(db, owner)).toBe(0);
});

it("undoes Claude's edit of an old note, and a change logged before pages had blocks", async () => {
  const from = () => ({ source: "claude" as const, batchId: crypto.randomUUID() });
  const [task, first] = [await oldTask(), from()];
  const edits = [{ action: "insert_after" as const, id: null, blocks: page("Added") }];
  await updateTask(db, owner, task.id, 1, { edits }, first);
  expect(await undoBatch(db, owner, first.batchId)).toMatchObject({ undone: [task.id] });
  expect(await open(task.id)).toEqual({ ...task, version: 3 });

  const second = from();
  await updateTask(db, owner, task.id, 3, { title: "Packed" }, second);
  await db
    .update(activityLog)
    .set({ before: { notes: "- Older" }, after: { notes: OLD } })
    .where(eq(activityLog.batchId, second.batchId));
  expect(await undoBatch(db, owner, second.batchId)).toMatchObject({ undone: [task.id] });
  expect(await open(task.id)).toMatchObject({ page: [{ type: "bulletListItem" }], original: "- Older" });
});

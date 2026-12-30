import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createEvent, listEvents } from "@/server/data/events";
import { createTask } from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
import { events, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { checkPage, MAX_BLOCKS } from "@/server/page/check";
import { fromMarkdownText } from "@/server/page/markdown";
import { addHousehold } from "../helpers/household";
import { createNeonTestDb } from "../helpers/neon";

let db: Database;
let drop: () => Promise<void>;
let owner: Viewer;

beforeAll(async () => {
  const neon = await createNeonTestDb(1);
  [db] = neon.instances;
  drop = neon.drop;
  [owner] = await addHousehold(db, "Alex", "Sam");
});
afterAll(() => drop?.());

const when = { allDay: true, startDate: "2027-01-14", endDate: "2027-01-14" } as const;
async function addTask() {
  const result = await createTask(db, owner, { title: "Pack", visibility: "shared", notes: "Old text" });
  if (!result.ok) throw new Error(result.reason);
  return result.task.id;
}
function page(markdown: string) {
  const result = checkPage(fromMarkdownText(markdown));
  if (!result.ok) throw new Error(result.reason);
  return result.page;
}

it.each(["# Trip\n\n- Café 👩‍👧\n  - **bold** \\ \"quoted\"\n\n| a | b |\n| - | - |\n| 1 | 2 |", "", "- a\n".repeat(MAX_BLOCKS)])(
  "gives back exactly the page it stored, and leaves the original text (%#)",
  async (markdown) => {
    const id = await addTask();
    const saved = page(markdown);
    await db.update(tasks).set(saved).where(eq(tasks.id, id));
    const [row] = await db.select().from(tasks).where(eq(tasks.id, id));
    // Through JSON, because a key with no value isn't stored.
    expect(row.blocks).toStrictEqual(JSON.parse(JSON.stringify(saved.blocks)));
    expect(row).toMatchObject({ blocksFormat: saved.blocksFormat, blocksText: saved.blocksText, notes: "Old text" });
    expect(checkPage(row.blocks)).toMatchObject({ ok: true });
  },
);

it("refuses a page saved without its version or words", async () => {
  const id = await addTask();
  const saved = page("Hello");
  for (const missing of ["blocks", "blocksFormat", "blocksText"] as const) {
    await expect(db.update(tasks).set({ ...saved, [missing]: null }).where(eq(tasks.id, id))).rejects.toMatchObject({
      cause: { constraint: "tasks_page_complete" },
    });
  }
  // Changing one alone is allowed only where all three are there.
  await expect(db.update(tasks).set({ blocksText: "Hello" }).where(eq(tasks.id, id))).rejects.toThrow();
  await expect(
    db.update(tasks).set({ ...saved, blocks: sql`'{}'::jsonb` }).where(eq(tasks.id, id)),
  ).rejects.toMatchObject({ cause: { constraint: "tasks_blocks_is_list" } });
});

it("keeps pages out of the list of events", async () => {
  const made = await createEvent(db, owner, { title: "Race", visibility: "shared", person: "both", when });
  if (!made.ok) throw new Error(made.reason);
  await db.update(events).set(page("A long page")).where(eq(events.id, made.event.id));
  const found = await listEvents(db, owner, { from: "2027-01-01", to: "2027-01-31" });
  expect(found).toMatchObject({ ok: true, events: [{ title: "Race" }] });
  expect(JSON.stringify(found)).not.toMatch(/A long page|blocks/);
});

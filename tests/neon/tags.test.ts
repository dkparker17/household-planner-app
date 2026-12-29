import { afterAll, beforeAll, expect, it } from "vitest";
import { createTag, deleteTag, listTags } from "@/server/data/tags";
import { createTask, getTask, updateTask } from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
import type { Database } from "@/server/db/types";
import { addHousehold } from "../helpers/household";
import { createNeonTestDb } from "../helpers/neon";

let a: Database;
let b: Database;
let drop: () => Promise<void>;
let owner: Viewer;
let other: Viewer;

beforeAll(async () => {
  const neon = await createNeonTestDb(2);
  [a, b] = neon.instances;
  drop = neon.drop;
  [owner, other] = await addHousehold(a, "Alex", "Sam");
});
afterAll(() => drop?.());

const rounds = Array.from({ length: 10 }, (_, i) => i + 1);

async function setUp(round: string) {
  const [old, next] = await Promise.all(
    ["old", "new"].map((name) => createTag(a, owner, { name: `${name} ${round}`, color: "blue" })),
  );
  if (!old.ok || !next.ok) throw new Error("setup failed");
  const task = await createTask(a, owner, { title: "Race", visibility: "shared", tagIds: [old.tag.id] });
  if (!task.ok) throw new Error(task.reason);
  return { old: old.tag, next: next.tag, task: task.task };
}

it.each(rounds)("deleting a tag while it is being added is always clean (round %i)", async (round) => {
  const { old, next, task } = await setUp(`add ${round}`);
  const [saved, deleted] = await Promise.all([
    updateTask(a, owner, task.id, 1, { tagIds: [old.id, next.id] }),
    deleteTag(b, other, next.id),
  ]);
  expect(deleted.ok).toBe(true);
  if (!saved.ok) expect(saved).toEqual({ ok: false, reason: "unknown_tag" });
  expect(await getTask(a, owner, task.id)).toMatchObject({ ok: true, task: { tagIds: [old.id] } });
});

it.each(rounds)("deleting a tag while it is being replaced is always clean (round %i)", async (round) => {
  const { old, next, task } = await setUp(`swap ${round}`);
  const [saved, deleted] = await Promise.all([
    updateTask(a, owner, task.id, 1, { tagIds: [next.id] }),
    deleteTag(b, other, old.id),
  ]);
  expect(deleted.ok).toBe(true);
  expect(saved).toMatchObject({ ok: true, task: { tagIds: [next.id] } });
});

it("two people adding the same tag at once get one tag", async () => {
  const results = await Promise.all([
    createTag(a, owner, { name: "Same", color: "blue" }),
    createTag(b, other, { name: "same", color: "coral" }),
  ]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: "name_taken" });
  expect((await listTags(a, owner)).filter((t) => t.name.toLowerCase() === "same")).toHaveLength(1);
});

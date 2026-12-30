import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { listLinks, setLinked, type ItemRef } from "@/server/data/links";
import { createNote, deleteNote, getNote, listNotes, updateNote } from "@/server/data/notes";
import { findItems, searchText } from "@/server/data/search";
import type { Viewer } from "@/server/data/viewer";
import { activityLog } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { addHousehold } from "../helpers/household";
import { createNeonTestDb } from "../helpers/neon";
import { page } from "../helpers/page";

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

const rounds = Array.from({ length: 8 }, (_, i) => i + 1);
async function add(title = "N") {
  const made = await createNote(a, owner, { title, visibility: "shared" });
  if (!made.ok) throw new Error(made.reason);
  return made.note.id;
}

it.each(rounds)("two people saving at once: one wins and the other is told (round %i)", async () => {
  const id = await add();
  const answers = await Promise.all([
    updateNote(a, owner, id, 1, { page: page("From Alex") }),
    updateNote(b, other, id, 1, { page: page("From Sam") }),
  ]);
  const won = answers.find((answer) => answer.ok);
  const lost = answers.find((answer) => !answer.ok);
  expect(lost).toMatchObject({ reason: "conflict", latest: { version: 2 } });
  expect(await getNote(a, owner, id)).toEqual(won);
  const log = await a.select().from(activityLog).where(and(eq(activityLog.itemType, "note"), eq(activityLog.itemId, id)));
  expect(log).toHaveLength(2);
});

it.each(rounds)("linking to a note while it is hidden or deleted is always clean (round %i)", async (round) => {
  const [one, two] = (await Promise.all([add(), add()])).map((id): ItemRef => ({ type: "note", id }));
  const [linked] = await Promise.all([
    setLinked(b, other, one, two, true),
    round % 2 ? updateNote(a, owner, two.id, 1, { visibility: "private" }) : deleteNote(a, owner, two.id),
  ]);
  if (!linked.ok) expect(linked.reason).toBe("not_found");
  expect(await listLinks(a, other, one)).toEqual({ ok: true, links: [] });
});

it("lists the last changed note first, with times as text", async () => {
  const [first, second] = [await add("First"), await add("Second")];
  await updateNote(a, owner, first, 1, { page: page("Café 👩‍👧") });
  const listed = (await listNotes(b, owner)).filter((note) => [first, second].includes(note.id));
  expect(listed.map((note) => note.title)).toEqual(["First", "Second"]);
  expect(listed[0]).toMatchObject({ excerpt: "Café 👩‍👧", tagIds: [], updatedAt: expect.stringMatching(/Z$/) });
});

it("searches titles and text the same way on real Postgres", async () => {
  const id = await add("Boiler ÉTÉ");
  await updateNote(a, owner, id, 1, { page: page(`${"x ".repeat(500)}code 0000 at the café 50%`) });
  const search = async (words: string, viewer = other) => {
    const result = await searchText(b, viewer, words);
    return result.ok ? result.found.map((item) => [item.type, item.id, item.part.includes("0000")]) : result.reason;
  };
  expect(await search("CAFÉ boiler")).toEqual([["note", id, true]]);
  expect(await search("été 50%")).toEqual([["note", id, true]]);
  expect(await findItems(b, other, "boiler")).toMatchObject({ ok: true, items: [{ type: "note", id, part: "" }], more: false });
  await updateNote(a, owner, id, 2, { visibility: "private" });
  expect(await search("boiler")).toEqual([]);
  expect(await findItems(b, other, "boiler")).toEqual({ ok: true, items: [], more: false });
});

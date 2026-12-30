import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isKnownChange } from "@/lib/known-change";
import { plainText } from "@/lib/page";
import { answerMessage } from "@/server/chat/answer";
import type { Ask } from "@/server/chat/claude";
import { decide, listExchanges } from "@/server/data/chat";
import { createEvent, deleteEvent } from "@/server/data/events";
import { listLinks } from "@/server/data/links";
import { createNote, getNote, listNotes, updateNote, type NewNote } from "@/server/data/notes";
import { searchText } from "@/server/data/search";
import { createTag, listTags } from "@/server/data/tags";
import { createTask, setTaskCompleted, type NewTask } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { fakeClaude, results, type Turn } from "./helpers/claude";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";
import { page } from "./helpers/page";

let db: Database;
let alex: Viewer;
let sam: Viewer;
let stranger: Viewer;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [alex, sam] = await addHousehold(db, "Alex Example", "Sam Example");
  [stranger] = await addHousehold(db, "Lee");
});

const done: Turn = { text: "Done." };
const call = (...tools: [string, unknown][]): Turn => ({ tools });
const find = (words?: string) => call(["search_notes", words === undefined ? {} : { words }]);

async function say(turns: Turn[], viewer = alex) {
  const claude = fakeClaude(...turns);
  const id = crypto.randomUUID();
  const sent = await answerMessage({ db, claude }, viewer, { id, text: "Hello" }, "America/New_York", () => {});
  if (!sent.ok) throw new Error(sent.reason);
  await sent.finished;
  const [exchange] = await listExchanges(db, viewer, id);
  // The screen refuses to show a card it can't fully describe, so it must know every real one.
  expect(exchange.confirmation?.changes.every(isKnownChange) ?? true).toBe(true);
  return { id, exchange, card: exchange.confirmation, asked: claude.asked };
}
const body = (request: Ask, i = 0) => results(request)[i].body;
const error = (request: Ask, i = 0) => body(request, i).error;

async function add(input: Partial<NewNote> = {}, viewer = alex) {
  const made = await createNote(db, viewer, { title: "House", visibility: "shared", ...input });
  if (!made.ok) throw new Error(made.reason);
  return made.note;
}
async function addTask(input: Partial<NewTask> = {}, viewer = alex) {
  const made = await createTask(db, viewer, { title: "Call plumber", visibility: "shared", ...input });
  if (!made.ok) throw new Error(made.reason);
  return made.task;
}
const allDay = { allDay: true, startDate: "2027-01-14", endDate: "2027-01-14" } as const;
const now = async (id: string) => {
  const found = await getNote(db, alex, id);
  return found.ok ? found.note : null;
};
const words = async (id: string) => plainText((await now(id))?.page ?? []);

describe("searching", () => {
  const titles = async (text: string, viewer = alex) => {
    const result = await searchText(db, viewer, text);
    return result.ok ? result.found.map((item) => item.title) : result.reason;
  };

  it("finds every word, in any order and capitals, in notes, tasks and events", async () => {
    await add({ title: "House", page: page("# Wifi\n\nThe *password* is example-one") });
    await addTask({ page: page("Ask about the WIFI box") });
    await createEvent(db, alex, { title: "Fix wifi", visibility: "shared", person: "both", when: allDay });
    const all = (await titles("wifi")) as string[];
    expect(all[0]).toBe("Fix wifi"); // In the title comes first.
    expect(all.slice(1).sort()).toEqual(["Call plumber", "House"]);
    expect(await titles("  PASSWORD\nwifi ")).toEqual(["House"]);
    expect(await titles("house pass")).toEqual(["House"]); // One in the title, one in the text.
    expect(await titles("wifi boat")).toEqual([]);
  });

  it("takes signs as plain text", async () => {
    await add({ title: "Sale", page: page("50% off, a_b and c\\\\d") });
    await add({ title: "Other", page: page("500 off, axb") });
    expect(await titles("50%")).toEqual(["Sale"]);
    expect(await titles("a_b")).toEqual(["Sale"]);
    expect(await titles("' or 1=1 --")).toEqual([]);
  });

  it("shows the part around the word, not the start of a long note", async () => {
    await add({ page: page(`${"before ".repeat(200)}the boiler code is 0000 ${"after ".repeat(200)}`) });
    const result = await searchText(db, alex, "boiler");
    const part = result.ok ? result.found[0].part : "";
    expect(part).toContain("the boiler code is 0000");
    expect(part).toHaveLength(300);
  });

  it("finds finished tasks, and text from before pages had blocks, but nothing deleted", async () => {
    const task = await addTask();
    await setTaskCompleted(db, alex, task.id, true);
    await db.update(tasks).set({ notes: "Old **boiler** notes", blocks: null, blocksFormat: null, blocksText: null }).where(eq(tasks.id, task.id));
    const event = await createEvent(db, alex, { title: "Boiler visit", visibility: "shared", person: "both", when: allDay });
    expect(await titles("boiler")).toEqual(["Boiler visit", "Call plumber"]);
    if (event.ok) await deleteEvent(db, alex, event.event.id);
    expect(await titles("boiler")).toEqual(["Call plumber"]);
  });

  it("never finds the other person's private items, or another household's", async () => {
    await add({ title: "Gift", visibility: "private", page: page("A surprise trip") });
    await addTask({ title: "Book", visibility: "private", page: page("surprise") });
    expect(await titles("surprise")).toHaveLength(2);
    expect(await titles("surprise", sam)).toEqual([]);
    await add({ title: "Shared surprise" });
    expect(await titles("surprise", stranger)).toEqual([]);
  });

  it("refuses nothing to search for, too much, and a broken character", async () => {
    for (const text of ["", "  ", "x".repeat(201), "a b c d e f g h i j k", "a\0"]) expect(await titles(text)).toBe("invalid");
  });

  it("stops at a limit and says so", async () => {
    for (let i = 0; i < 4; i += 1) await add({ title: `Plan ${i}` });
    const result = await searchText(db, alex, "plan", { limit: 3 });
    expect(result).toMatchObject({ ok: true, more: true });
    expect(result.ok && result.found).toHaveLength(3);
  });
});

describe("notes from chat", () => {
  it("answers from a note it searched for and opened", async () => {
    const tag = await createTag(db, alex, { name: "Home", color: "green" });
    const note = await add({ page: page("# Wifi\n\nexample-one"), tagIds: tag.ok ? [tag.tag.id] : [] });
    const task = await addTask({ page: page("wifi box") });
    const { asked } = await say([find("wifi"), call(["get_note", { id: note.id }]), done]);
    const found = body(asked[1]).found as Record<string, unknown>[];
    // Saved in the same millisecond, either can come first.
    expect(found.sort((a, b) => (a.type === "task" ? -1 : b.type === "task" ? 1 : 0))).toMatchObject([
      { type: "task", id: task.id, title: "Call plumber", part: "wifi box" },
      { type: "note", id: note.id, title: "House", tags: ["Home"], owner: "me", part: "Wifi\nexample-one" },
    ]);
    expect(body(asked[2])).toMatchObject({ title: "House", text: [{ block: "b1", markdown: "# Wifi" }, { block: "b2", markdown: "example-one" }], links: [] });
  });

  it("lists notes without words, with how they begin", async () => {
    await add({ title: "First", page: page("One") });
    await add({ title: "Second" });
    await add({ title: "Hidden", visibility: "private" }, sam);
    const { asked } = await say([find(), done]);
    const listed = body(asked[1]).notes as { title: string }[];
    expect(listed.sort((a, b) => a.title.localeCompare(b.title))).toMatchObject([{ title: "First", begins: "One" }, { title: "Second", begins: "" }]);
    expect(JSON.stringify(asked)).not.toContain("Hidden");
  });

  it("adds a note from Markdown, and one Undo takes it back", async () => {
    const { id, exchange } = await say([
      call(["create_note", { title: "Packing", visibility: "shared", text: "# Clothes\n\n- [ ] Hat\n- [ ] Socks" }]),
      done,
    ]);
    const [note] = await listNotes(db, sam);
    expect(note).toMatchObject({ title: "Packing", ownerId: alex.userId, excerpt: "Clothes\nHat\nSocks" });
    expect(exchange.changes).toMatchObject([{ action: "create", itemType: "note", source: "claude", title: "Packing" }]);
    expect(await undoBatch(db, alex, id)).toMatchObject({ ok: true, skipped: [] });
    expect(await listNotes(db, sam)).toEqual([]);
  });

  it("changes only the blocks it names, after opening the note", async () => {
    const note = await add({ page: page("- [ ] Hat\n- [ ] Socks\n\nKeep me") });
    const tick = { id: note.id, edits: [{ action: "replace", block: "b1", markdown: "- [x] Hat" }] };
    const { asked } = await say([call(["edit_notes", tick]), find("hat"), call(["edit_notes", tick]), call(["get_note", { id: note.id }]), call(["edit_notes", tick]), done]);
    expect(error(asked[1])).toMatch(/get_note/);
    expect(error(asked[3])).toMatch(/get_note/); // A search shows only part of it.
    expect(body(asked[5]).saved).toMatchObject({ text: [{ markdown: "- [x] Hat" }, { markdown: "- [ ] Socks" }, { markdown: "Keep me" }] });
    const after = await now(note.id);
    expect(after?.page.slice(1)).toEqual(note.page.slice(1));
  });

  it("changes the title and tags straight from a search, but not over a newer edit", async () => {
    const note = await add({ page: page("Text") });
    const rename: Turn = call(["update_note", { id: note.id, title: "Our house", newTags: ["Home"] }]);
    const blind = await say([rename, done]);
    expect(error(blind.asked[1])).toMatch(/search_notes/);
    const late = await say([
      find("text"),
      async () => {
        await updateNote(db, sam, note.id, 1, { page: page("From Sam") });
        return call(["update_note", { id: note.id, title: "Our house" }]) as { tools: [string, unknown][] };
      },
      done,
    ]);
    expect(error(late.asked[2])).toMatch(/changed since/);
    const { card } = await say([find("house"), rename, done]);
    expect(await now(note.id)).toMatchObject({ title: "Our house", tagIds: [] });
    expect(card?.changes).toMatchObject([{ type: "note", action: "tag", newTags: ["Home"], title: "Our house" }]);
    expect(await decide(db, alex, card!.id, true)).toMatchObject({ ok: true, refused: [] });
    const [tag] = await listTags(db, alex);
    expect(await now(note.id)).toMatchObject({ tagIds: [tag.id] });
    expect(await words(note.id)).toBe("From Sam");
  });

  it("holds deleting and sharing until the button is pressed", async () => {
    const [old, secret] = [await add({ title: "Old" }), await add({ title: "Secret", visibility: "private", page: page("x") })];
    const { card } = await say([
      find(),
      call(["delete_note", { id: old.id }], ["update_note", { id: secret.id, visibility: "shared" }]),
      done,
    ]);
    expect(card?.changes).toMatchObject([
      { type: "note", action: "delete", title: "Old" },
      { type: "note", action: "update", title: "Secret" },
    ]);
    expect((await listNotes(db, sam)).map((n) => n.title)).toEqual(["Old"]);
    expect(await decide(db, sam, card!.id, true)).toMatchObject({ ok: false });
    expect(await decide(db, alex, card!.id, true)).toMatchObject({ ok: true, refused: [] });
    expect((await listNotes(db, sam)).map((n) => n.title)).toEqual(["Secret"]);
  });

  it("counts notes with everything else toward the five changes", async () => {
    const make = (n: number): [string, unknown][] => Array.from({ length: n }, (_, i) => ["create_note", { title: `N${i}`, visibility: "shared" }]);
    const { card } = await say([call(...make(5), ["create_task", { title: "T", visibility: "shared" }]), done]);
    expect(card?.changes).toHaveLength(6);
    expect(await listNotes(db, alex)).toEqual([]);
    expect((await say([call(...make(5)), done])).card).toBeNull();
  });

  it("links a new note to a task found by searching", async () => {
    const task = await addTask({ page: page("boiler") });
    let id = "";
    await say([
      find("boiler"),
      call(["create_note", { title: "Boiler", visibility: "shared" }]),
      (request) => {
        id = (body(request).saved as { id: string }).id;
        return { tools: [["link_items", { id, otherId: task.id, linked: true }]] };
      },
      done,
    ]);
    expect(await listLinks(db, alex, { type: "note", id })).toMatchObject({ links: [{ id: task.id }] });
  });

  it("keeps a private note from the other person's Claude, whatever it asks", async () => {
    const secret = await add({ title: "Surprise party", visibility: "private", page: page("At the lake") });
    const { asked, card } = await say(
      [
        find("surprise"),
        find(),
        call(["get_note", { id: secret.id }], ["update_note", { id: secret.id, title: "x" }], ["delete_note", { id: secret.id }], ["edit_notes", { id: secret.id, edits: [{ action: "insert_after", block: null, markdown: "x" }] }], ["get_note", { id: crypto.randomUUID() }]),
        done,
      ],
      sam,
    );
    expect(JSON.stringify(asked)).not.toMatch(/Surprise party|lake/);
    expect(error(asked[3], 0)).toBe(error(asked[3], 4)); // The same as for one that doesn't exist.
    expect(card).toBeNull();
    expect(await now(secret.id)).toMatchObject({ version: 1 });
  });

  it("doesn't take a note's ID for a task, or the other way round", async () => {
    const [note, task] = [await add(), await addTask()];
    const { asked } = await say([
      find("house"),
      call(["get_task", { id: note.id }], ["get_note", { id: task.id }], ["delete_task", { id: note.id }], ["update_note", { id: task.id, title: "x" }]),
      done,
    ]);
    expect(results(asked[2]).every((result) => result.isError)).toBe(true);
  });
});

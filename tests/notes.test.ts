import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { afterSaving } from "@/lib/draft";
import { toNoteDraft, toNoteSummary } from "@/lib/note-client";
import { listActivity } from "@/server/data/activity";
import { createEvent, updateEvent } from "@/server/data/events";
import { exportItem } from "@/server/data/export";
import { findToLink, listLinks, setLinked, type ItemRef } from "@/server/data/links";
import {
  createNote,
  deleteNote,
  getNote,
  listNotes,
  restoreNote,
  updateNote,
  type NewNote,
  type Note,
} from "@/server/data/notes";
import { createTag, deleteTag } from "@/server/data/tags";
import { createTask } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { notes, noteTags } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { fromMarkdownText } from "@/server/page/markdown";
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

async function add(input: Partial<NewNote> = {}, viewer = alex): Promise<Note> {
  const made = await createNote(db, viewer, { title: "Trip ideas", visibility: "shared", ...input });
  if (!made.ok) throw new Error(made.reason);
  return made.note;
}
async function addTag(name: string, viewer = alex) {
  const made = await createTag(db, viewer, { name, color: "green" });
  if (!made.ok) throw new Error(made.reason);
  return made.tag.id;
}
const titles = async (viewer: Viewer) => (await listNotes(db, viewer)).map((note) => note.title).sort();
const NOT_FOUND = { ok: false, reason: "not_found" };

describe("who can see and change a note", () => {
  it("shows shared notes to both people, and private ones to their owner only", async () => {
    const [open, secret] = [await add(), await add({ title: "Surprise", visibility: "private" })];
    expect(await titles(alex)).toEqual(["Surprise", "Trip ideas"]);
    expect(await titles(sam)).toEqual(["Trip ideas"]);
    expect(await titles(stranger)).toEqual([]);
    expect(await getNote(db, sam, open.id)).toMatchObject({ ok: true, note: { title: "Trip ideas" } });
    for (const [viewer, id] of [[sam, secret.id], [stranger, open.id], [sam, crypto.randomUUID()]] as const) {
      expect(await getNote(db, viewer, id)).toEqual(NOT_FOUND);
      expect(await updateNote(db, viewer, id, 1, { title: "Mine" })).toEqual(NOT_FOUND);
      expect(await deleteNote(db, viewer, id)).toEqual(NOT_FOUND);
    }
  });

  it("lets either person edit a shared note, but only its owner hide it", async () => {
    const note = await add();
    expect(await updateNote(db, sam, note.id, 1, { title: "Trips" })).toMatchObject({ ok: true, note: { version: 2 } });
    expect(await updateNote(db, sam, note.id, 2, { visibility: "private" })).toEqual({ ok: false, reason: "owner_only" });
    expect(await updateNote(db, alex, note.id, 2, { visibility: "private" })).toMatchObject({ ok: true });
    expect(await titles(sam)).toEqual([]);
  });

  it("refuses an owner or household sent with the request, and a missing visibility", async () => {
    for (const input of [
      { title: "T", visibility: "shared", ownerId: sam.userId },
      { title: "T", visibility: "shared", householdId: stranger.householdId },
      { title: "T" },
      { title: " ", visibility: "shared" },
      null,
    ]) {
      expect(await createNote(db, alex, input as NewNote)).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it("has a database that insists on an owner in the household and a whole page", async () => {
    const row = { householdId: alex.householdId, ownerId: alex.userId, title: "T", visibility: "shared" as const, blocks: [], blocksFormat: 1, blocksText: "" };
    await expect(db.insert(notes).values({ ...row, ownerId: stranger.userId })).rejects.toThrow();
    await expect(db.insert(notes).values({ ...row, blocksText: null as never })).rejects.toThrow();
    const note = await add();
    const tagId = await addTag("Theirs", stranger);
    await expect(db.insert(noteTags).values({ householdId: alex.householdId, noteId: note.id, tagId })).rejects.toThrow();
  });
});

describe("a note's text", () => {
  it("is saved as blocks with its words, which the list shows the start of", async () => {
    const blocks = page(`# Places\n\n- **Lisbon**\n- ${"x".repeat(300)}`);
    const note = await add({ page: blocks });
    expect(note).toMatchObject({ page: blocks, pageFormat: 1, original: "" });
    const [listed] = await listNotes(db, sam);
    expect(listed.excerpt).toHaveLength(200);
    expect(listed.excerpt).toMatch(/^Places\nLisbon\nx+$/);
    expect(listed).not.toHaveProperty("page");
    // The browser shows the same until the list is loaded again.
    expect(toNoteSummary(note)).toEqual({ ...listed });
  });

  it("refuses a page that breaks the rules, or is too long, and saves nothing", async () => {
    const note = await add();
    const bad = [{ id: "a", type: "image", props: { url: "https://example.com" }, children: [] }];
    expect(await updateNote(db, alex, note.id, 1, { page: bad })).toEqual({ ok: false, reason: "invalid" });
    const long = fromMarkdownText("x".repeat(100_001));
    expect(await updateNote(db, alex, note.id, 1, { page: long })).toEqual({ ok: false, reason: "page_too_long" });
    expect(await getNote(db, alex, note.id)).toMatchObject({ note: { version: 1, page: [] } });
  });

  it("isn't overwritten by an edit made on an older version", async () => {
    const note = await add();
    await updateNote(db, sam, note.id, 1, { page: page("From Sam") });
    const late = await updateNote(db, alex, note.id, 1, { page: page("From Alex") });
    expect(late).toMatchObject({ ok: false, reason: "conflict", latest: { version: 2, page: page("From Sam") } });
    expect(await updateNote(db, alex, note.id, undefined as never, { title: "T" })).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("tags, deleting and history", () => {
  it("keeps tags as a set, and only this household's", async () => {
    const [trip, food] = [await addTag("Trip"), await addTag("Food")];
    const note = await add({ tagIds: [trip] });
    expect(await updateNote(db, sam, note.id, 1, { tagIds: [food, trip, food] })).toMatchObject({ note: { tagIds: [food, trip].sort() } });
    expect(await updateNote(db, alex, note.id, 2, { tagIds: [await addTag("X", stranger)] })).toEqual({ ok: false, reason: "unknown_tag" });
    await deleteTag(db, alex, trip);
    expect(await listNotes(db, alex)).toMatchObject([{ tagIds: [food], version: 2 }]);
  });

  it("hides a deleted note and brings it back, unless it changed since", async () => {
    const note = await add();
    expect(await deleteNote(db, sam, note.id)).toMatchObject({ ok: true, note: { version: 2 } });
    expect(await titles(alex)).toEqual([]);
    expect(await getNote(db, alex, note.id)).toEqual(NOT_FOUND);
    expect(await restoreNote(db, alex, note.id, 1)).toMatchObject({ ok: false, reason: "conflict" });
    expect(await restoreNote(db, sam, note.id, 2)).toMatchObject({ ok: true });
    expect(await titles(alex)).toEqual(["Trip ideas"]);
  });

  it("logs every change, and never a private note to the other person", async () => {
    const [open, secret] = [await add(), await add({ title: "Surprise", visibility: "private" })];
    await updateNote(db, alex, open.id, 1, { page: page("New") });
    await updateNote(db, alex, secret.id, 1, { title: "Party" });
    const seenBySam = await listActivity(db, sam);
    expect(seenBySam.map((entry) => [entry.itemType, entry.title])).toEqual([["note", "Trip ideas"], ["note", "Trip ideas"]]);
    expect(await listActivity(db, alex)).toHaveLength(4);
    // Shared later, what happened while it was private stays hidden.
    await updateNote(db, alex, secret.id, 2, { visibility: "shared" });
    expect(await listActivity(db, sam)).toHaveLength(2);
  });

  it("is part of undoing a chat message", async () => {
    const note = await add({ page: page("Before") });
    const batchId = crypto.randomUUID();
    const origin = { source: "claude", batchId } as const;
    await updateNote(db, alex, note.id, 1, { title: "Changed", page: page("After") }, origin);
    const made = await createNote(db, alex, { title: "New", visibility: "shared" }, origin);
    expect(await undoBatch(db, alex, batchId)).toMatchObject({ ok: true, skipped: [] });
    expect(await getNote(db, alex, note.id)).toMatchObject({ note: { title: "Trip ideas", page: page("Before") } });
    expect(made.ok && (await getNote(db, alex, made.note.id))).toEqual(NOT_FOUND);
  });
});

describe("links to notes", () => {
  const ref = (type: ItemRef["type"], id: string): ItemRef => ({ type, id });
  const when = { allDay: true, startDate: "2027-01-14", endDate: "2027-01-14" } as const;

  it("join a note to a task, an event or another note, from both ends", async () => {
    const [note, other] = [await add(), await add({ title: "Packing" })];
    const task = await createTask(db, alex, { title: "Book", visibility: "shared" });
    const event = await createEvent(db, alex, { title: "Flight", visibility: "shared", person: "both", when });
    if (!task.ok || !event.ok) throw new Error("setup failed");
    const ends = [ref("task", task.task.id), ref("event", event.event.id), ref("note", other.id)];
    for (const end of ends) expect(await setLinked(db, sam, ref("note", note.id), end, true)).toEqual({ ok: true, changed: true });
    const found = await listLinks(db, sam, ref("note", note.id));
    expect(found.ok && found.links.map((link) => link.title).sort()).toEqual(["Book", "Flight", "Packing"]);
    for (const end of ends) {
      expect(await listLinks(db, alex, end)).toEqual({ ok: true, links: [{ type: "note", id: note.id, title: "Trip ideas", visibility: "shared" }] });
    }
    expect((await listActivity(db, sam)).filter((entry) => entry.itemType === "link")).toHaveLength(3);
    expect(await findToLink(db, alex, ends[0], "pack")).toMatchObject({ ok: true, items: [{ type: "note", title: "Packing" }] });
  });

  it("never show a private note, not even its history", async () => {
    const [secret, open] = [await add({ title: "Surprise", visibility: "private" }), await add()];
    expect(await setLinked(db, sam, ref("note", open.id), ref("note", secret.id), true)).toEqual(NOT_FOUND);
    const before = JSON.stringify([await getNote(db, sam, open.id), await listActivity(db, sam)]);
    await setLinked(db, alex, ref("note", open.id), ref("note", secret.id), true);
    expect(await listLinks(db, sam, ref("note", open.id))).toEqual({ ok: true, links: [] });
    expect(JSON.stringify([await getNote(db, sam, open.id), await listActivity(db, sam)])).toBe(before);
    expect(await findToLink(db, sam, ref("note", open.id), "")).toMatchObject({ items: [] });
    expect(await listLinks(db, stranger, ref("note", open.id))).toEqual(NOT_FOUND);
  });

  it("are undone with the chat message that made them", async () => {
    const [one, two] = [await add(), await add({ title: "Two" })];
    const batchId = crypto.randomUUID();
    await setLinked(db, alex, ref("note", one.id), ref("note", two.id), true, { source: "claude", batchId });
    expect(await undoBatch(db, alex, batchId)).toMatchObject({ ok: true, skipped: [] });
    expect(await listLinks(db, alex, ref("note", one.id))).toEqual({ ok: true, links: [] });
  });
});

describe("exporting", () => {
  const file = async (type: ItemRef["type"], id: string, viewer = alex, date?: string) => {
    const result = await exportItem(db, viewer, { type, id }, date);
    if (!result.ok) throw new Error(result.reason);
    return result.file;
  };

  it("writes a note as Markdown, apart from its details", async () => {
    const note = await add({ title: "Trip: ideas/plans?", page: page("- **Lisbon**\n- [x] Book"), tagIds: [await addTag("Travel")] });
    expect(await file("note", note.id, sam)).toEqual({
      name: "Trip ideas plans.md",
      text: "# Trip: ideas/plans?\n\n- **Tags:** Travel\n\n***\n\n- **Lisbon**\n\n* [x] Book\n",
    });
    expect((await file("note", (await add({ title: "Empty" })).id)).text).toBe("# Empty\n");
  });

  it("writes a task's details, and escapes a title that looks like Markdown", async () => {
    const made = await createTask(db, alex, { title: "*Pay* rent", visibility: "shared", dueDate: "2027-01-14", priority: "high", assigneeId: "both" });
    if (!made.ok) throw new Error(made.reason);
    const { text } = await file("task", made.task.id);
    expect(text).toBe("# \\*Pay\\* rent\n\n- **Due:** Thu, Jan 14, 2027\n- **Priority:** High\n- **Assigned to:** Alex Example and Sam Example\n");
  });

  it("writes an event's times in its own time zone, or one of its dates", async () => {
    const when = { allDay: false, start: "2027-01-14T23:00", end: "2027-01-15T01:30", timeZone: "America/New_York" } as const;
    const repeats = { every: "week", until: "2027-03-01" } as const;
    const made = await createEvent(db, alex, { title: "Call", visibility: "shared", person: alex.userId, when, repeats, location: "Desk" });
    if (!made.ok) throw new Error(made.reason);
    const { text } = await file("event", made.event.id);
    expect(text).toContain("**When:** Thu, Jan 14, 2027, 11:00 PM – Fri, Jan 15, 2027, 1:30 AM (America/New York)");
    expect(text).toContain("**Repeats:** Every week until Mon, Mar 1, 2027");
    const date = "2027-01-21";
    await updateEvent(db, alex, made.event.id, 1, { page: page("Only this one") }, undefined, { scope: "one", date });
    expect((await file("event", made.event.id, alex, date)).text).toMatch(/Jan 21, 2027[\s\S]*Only this one/);
    expect((await file("event", made.event.id)).text).not.toContain("Only this one");
  });

  it("is refused like opening is, and never puts a private title in a shared item's file", async () => {
    const [open, secret] = [await add(), await add({ title: "Surprise", visibility: "private" })];
    await setLinked(db, alex, { type: "note", id: open.id }, { type: "note", id: secret.id }, true);
    expect(await exportItem(db, sam, { type: "note", id: secret.id })).toEqual(NOT_FOUND);
    expect(await exportItem(db, stranger, { type: "note", id: open.id })).toEqual(NOT_FOUND);
    expect((await file("note", open.id)).text).not.toContain("Surprise");
    expect((await file("note", secret.id)).text).toContain("**Links:** Trip ideas");
    for (const bad of [{ type: "tag", id: open.id }, { type: "note", id: "1" }]) {
      expect(await exportItem(db, alex, bad as ItemRef)).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it.each([["...", "Untitled.md"], ["a\u0000/\n b", "a b.md"], ["👩‍👧 list", "👩‍👧 list.md"], ["x".repeat(79) + "👍", `${"x".repeat(79)}.md`]])(
    "gives %j a name every device accepts",
    async (title, name) => {
      const note = await add();
      await db.update(notes).set({ title: title.replace("\u0000", "") }).where(eq(notes.id, note.id));
      expect((await file("note", note.id)).name).toBe(name);
    },
  );
});

describe("a form that stays open after saving", () => {
  const draft = toNoteDraft({ id: "1", ownerId: "a", visibility: "shared", title: " Trip ", version: 1, page: page("One"), pageFormat: 1, original: "", tagIds: ["x", "gone"], updatedAt: "" });
  it("takes on what the server saved, and keeps anything typed since", () => {
    const saved = { ...draft, title: "Trip", page: page("One"), tagIds: ["x"] };
    const after = afterSaving(draft, draft, saved);
    expect(after).toEqual(saved);
    expect(after.page).toBe(draft.page); // The same object, so the editor keeps its cursor.
    const newer = { ...draft, page: page("Two") };
    expect(afterSaving(newer, { page: draft.page }, saved)).toEqual({ ...newer });
  });
});

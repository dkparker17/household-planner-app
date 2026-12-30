import { eq, or, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { answerMessage } from "@/server/chat/answer";
import { listActivity, type Origin } from "@/server/data/activity";
import { listExchanges } from "@/server/data/chat";
import { createEvent, deleteEvent, getEvent, restoreEvent, updateEvent, type NewEvent } from "@/server/data/events";
import { findToLink, listLinks, setLinked, type ItemRef } from "@/server/data/links";
import { createTask, deleteTask, getTask, setTaskCompleted, updateTask, type NewTask } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, links } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { fakeClaude, results, type Turn } from "./helpers/claude";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";

let db: Database;
let alex: Viewer;
let sam: Viewer;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [alex, sam] = await addHousehold(db, "Alex Example", "Sam Example");
});

type Ref = ItemRef & { title: string };
const task = async (title: string, input: Partial<NewTask> = {}, viewer = alex): Promise<Ref> => {
  const made = await createTask(db, viewer, { title, visibility: "shared", ...input });
  if (!made.ok) throw new Error(made.reason);
  return { type: "task", id: made.task.id, title };
};
const when = { allDay: true, startDate: "2027-01-14", endDate: "2027-01-14" } as const;
const event = async (title: string, input: Partial<NewEvent> = {}, viewer = alex): Promise<Ref> => {
  const made = await createEvent(db, viewer, { title, visibility: "shared", person: "both", when, ...input });
  if (!made.ok) throw new Error(made.reason);
  return { type: "event", id: made.event.id, title };
};
const mine = () => ({ visibility: "private" as const, person: alex.userId });
const ref = ({ type, id }: Ref): ItemRef => ({ type, id });
const set = (one: Ref, other: Ref, linked = true, viewer = alex, origin?: Origin) =>
  setLinked(db, viewer, ref(one), ref(other), linked, origin);
/** Sorted by title. This database's clock is coarse, so links made in a row can share a time. */
const linked = async (item: Ref, viewer = alex) => {
  const found = await listLinks(db, viewer, ref(item));
  return found.ok ? found.links.map((link) => link.title).sort() : found.reason;
};
const find = async (item: Ref, text = "", viewer = alex) => {
  const found = await findToLink(db, viewer, ref(item), text);
  return found.ok ? found.items.map((other) => other.title) : found.reason;
};
const NOT_FOUND = { ok: false, reason: "not_found" };

describe("linking", () => {
  it("shows a link from both ends, for any mix of tasks and events", async () => {
    const [t1, t2, e1, e2] = [await task("T1"), await task("T2"), await event("E1"), await event("E2")];
    for (const [one, other] of [[t1, e1], [t1, t2], [e2, e1], [e2, t1]]) {
      expect(await set(one, other)).toEqual({ ok: true, changed: true });
    }
    expect(await linked(t1)).toEqual(["E1", "E2", "T2"]);
    expect(await linked(e1, sam)).toEqual(["E2", "T1"]);
    expect(await linked(t2)).toEqual(["T1"]);
  });

  it("lists the oldest link first", async () => {
    const t = await task("T");
    for (const [i, title] of ["Third", "First", "Second"].entries()) {
      const e = await event(title);
      await set(t, e);
      const createdAt = new Date(Date.UTC(2027, 0, [3, 1, 2][i]));
      await db.update(links).set({ createdAt }).where(or(eq(links.aId, e.id), eq(links.bId, e.id)));
    }
    const found = await listLinks(db, alex, ref(t));
    expect(found.ok && found.links.map((link) => link.title)).toEqual(["First", "Second", "Third"]);
  });

  it("links a pair once, from either side, and never to itself", async () => {
    const [t, e] = [await task("T"), await event("E")];
    await set(t, e);
    expect(await set(e, t, true, sam)).toEqual({ ok: true, changed: false });
    expect(await linked(t)).toEqual(["E"]);
    expect(await set(t, t)).toEqual({ ok: false, reason: "invalid" });
  });

  it("unlinks and links again, and does nothing if there is nothing to do", async () => {
    const [t, e] = [await task("T"), await event("E")];
    expect(await set(t, e, false)).toEqual({ ok: true, changed: false });
    await set(t, e);
    expect(await set(e, t, false, sam)).toEqual({ ok: true, changed: true });
    expect([await linked(t), await linked(e)]).toEqual([[], []]);
    await set(t, e);
    expect(await linked(e)).toEqual(["T"]);
  });

  it("hides links to a deleted item, and brings them back with it", async () => {
    const [t, e] = [await task("T"), await event("E")];
    await set(t, e);
    await deleteEvent(db, sam, e.id);
    expect(await linked(t)).toEqual([]);
    expect(await linked(e)).toBe("not_found");
    expect(await set(t, e)).toEqual(NOT_FOUND);
    await restoreEvent(db, sam, e.id, 2);
    expect(await linked(t)).toEqual(["E"]);
  });

  it("refuses anything malformed", async () => {
    const t = await task("T");
    for (const bad of [{ type: "dashboard", id: t.id }, { type: "task", id: "1" }, { ...ref(t), ownerId: "x" }, null]) {
      expect(await setLinked(db, alex, ref(t), bad as ItemRef, true)).toEqual({ ok: false, reason: "invalid" });
      expect(await listLinks(db, alex, bad as ItemRef)).toEqual({ ok: false, reason: "invalid" });
    }
    // The right ID with the wrong type is not a match.
    const e = await event("E");
    expect(await setLinked(db, alex, ref(t), { type: "task", id: e.id }, true)).toEqual(NOT_FOUND);
    expect(await findToLink(db, alex, ref(t), 5 as unknown as string)).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("what a link gives away", () => {
  it("can't be made to, or read from, something the viewer can't see", async () => {
    const [secret, open] = [await event("Surprise", mine()), await task("T")];
    const missing = { ...secret, id: crypto.randomUUID() };
    expect(await set(open, secret, true, sam)).toEqual(NOT_FOUND);
    expect(await set(open, missing, true, sam)).toEqual(NOT_FOUND);
    expect(await linked(secret, sam)).toBe("not_found");
    const [stranger] = await addHousehold(db, "Lee");
    expect(await set(open, await task("Theirs", {}, stranger))).toEqual(NOT_FOUND);
    expect(await linked(open, stranger)).toBe("not_found");
  });

  it("leaves no trace on a shared item linked to a private one", async () => {
    const [secret, open] = [await event("Surprise", mine()), await task("T")];
    const look = async () => JSON.stringify([await getTask(db, sam, open.id), await listLinks(db, sam, ref(open)), await listActivity(db, sam)]);
    const before = await look();
    await set(open, secret);
    expect(await linked(open)).toEqual(["Surprise"]);
    expect(await look()).toBe(before); // Not even a new version number.
    await set(open, secret, false);
    expect(await look()).toBe(before);
    // Alex's own list does say so.
    const own = (await listActivity(db, alex)).filter((entry) => entry.itemType === "link");
    expect(own.map((entry) => entry.action).sort()).toEqual(["create", "delete"]);
  });

  it("hides the link and its history once either end is made private", async () => {
    const [t, e] = [await task("T"), await event("E", { person: alex.userId })];
    await set(t, e);
    const about = async () => (await listActivity(db, sam)).filter((entry) => entry.itemType === "link");
    expect(await about()).toHaveLength(1);
    await updateEvent(db, alex, e.id, 1, { visibility: "private" });
    expect([await linked(t, sam), await about()]).toEqual([[], []]);
    // Sharing it again doesn't reveal what was done while it was private.
    await set(t, e, false);
    await updateEvent(db, alex, e.id, 2, { visibility: "shared" });
    expect((await about()).map((entry) => entry.action)).toEqual(["create"]);
  });

  it("only suggests what the viewer can see and hasn't linked", async () => {
    const [t, e] = [await task("Call dentist"), await event("Dentist")];
    // Further away than the other one, so it comes second.
    await event("Dentist surprise", { ...mine(), when: { allDay: true, startDate: "2100-01-14", endDate: "2100-01-14" } });
    const old = await task("Dentist bill");
    await setTaskCompleted(db, alex, old.id, true);
    await deleteTask(db, alex, (await task("Dentist deleted")).id);
    expect(await find(t, "DENTIST")).toEqual(["Dentist bill", "Dentist", "Dentist surprise"]);
    expect(await find(t, "dentist", sam)).toEqual(["Dentist bill", "Dentist"]);
    expect(await find(t, "%")).toEqual([]);
    await set(t, e);
    expect(await find(t, "dentist", sam)).toEqual(["Dentist bill"]);
    expect(await find(e)).toEqual(["Dentist bill", "Dentist surprise"]);
  });
});

describe("history and undo", () => {
  const claude = (): Origin & { batchId: string } => ({ source: "claude", batchId: crypto.randomUUID() });

  it("logs each change with both titles", async () => {
    const [t, e] = [await task("T"), await event("E")];
    await set(t, e);
    await set(t, e, true);
    await set(t, e, false, sam);
    const entries = (await listActivity(db, sam)).filter((entry) => entry.itemType === "link");
    expect(entries.map((entry) => [entry.action, entry.actorId]).sort()).toEqual([["create", alex.userId], ["delete", sam.userId]]);
    expect(["T and E", "E and T"]).toContain(entries[0].title);
  });

  it("undoes linking and unlinking, once", async () => {
    const [t, e, other] = [await task("T"), await event("E"), await event("Other")];
    await set(t, other);
    const from = claude();
    await set(t, e, true, alex, from);
    await set(t, other, false, alex, from);
    expect(await undoBatch(db, sam, from.batchId)).toEqual(NOT_FOUND);
    expect(await undoBatch(db, alex, from.batchId)).toMatchObject({ ok: true, skipped: [] });
    expect(await linked(t)).toEqual(["Other"]);
    const rows = await db.select().from(activityLog).where(eq(activityLog.batchId, from.batchId));
    expect(await undoBatch(db, alex, from.batchId)).toMatchObject({ ok: true, skipped: [] });
    expect(await db.select().from(activityLog).where(eq(activityLog.batchId, from.batchId))).toHaveLength(rows.length);
  });

  it("leaves a link alone if anyone changed it since, or hid an end", async () => {
    const [t, e, f] = [await task("T"), await event("E"), await event("F", { person: sam.userId }, sam)];
    const from = claude();
    await set(t, e, true, alex, from);
    await set(t, f, true, alex, from);
    await set(t, e, false, sam);
    await set(t, e, true, sam);
    await updateEvent(db, sam, f.id, 1, { visibility: "private" });
    const answer = await undoBatch(db, alex, from.batchId);
    expect(answer).toMatchObject({ undone: [], skipped: [{ latest: null }, { latest: null }] });
    expect(await linked(t, sam)).toEqual(["E", "F"]);
  });
});

it("keeps the rules in the database too", async () => {
  const [t, e] = [await task("T"), await event("E")];
  const [stranger] = await addHousehold(db, "Lee");
  const [a, b] = [t, e].sort((x, y) => (x.id < y.id ? -1 : 1));
  const row = (one: Ref, two: Ref, more = {}) => ({ householdId: alex.householdId, aType: one.type, aId: one.id, bType: two.type, bId: two.id, ...more });
  const refused = async (values: ReturnType<typeof row>) => {
    const error = await db.insert(links).values(values).then(() => null, (e: Error) => e.cause as { constraint: string });
    return error?.constraint;
  };
  expect(await refused(row(b, a))).toBe("links_ends_in_order");
  expect(await refused(row(a, a))).toBe("links_ends_in_order");
  expect(await refused(row(a, b, { householdId: stranger.householdId }))).toMatch(/_in_household$/);
  expect(await refused(row({ ...a, type: b.type }, b))).toMatch(/_in_household$/);
  expect(await refused(row({ ...a, type: "dashboard" as "task" }, b))).toBe("links_types_known");
  await db.insert(links).values(row(a, b));
  expect(await refused(row(a, b))).toBe("links_pair_unique");
  await expect(db.execute(sql`update links set a_task_id = null`)).rejects.toThrow();
});

describe("links from chat", () => {
  const month = { from: "2027-01-01", to: "2027-01-31" };
  const look: Turn = { tools: [["list_tasks", {}], ["list_events", month]] };
  const done: Turn = { text: "Done." };
  async function say(...turns: Turn[]) {
    const claude = fakeClaude(...turns);
    const id = crypto.randomUUID();
    const sent = await answerMessage({ db, claude }, alex, { id, text: "Hi" }, "America/New_York", () => {});
    if (!sent.ok) throw new Error(sent.reason);
    await sent.finished;
    return { id, exchange: (await listExchanges(db, alex, id))[0], asked: claude.asked };
  }
  const link = (one: Ref, other: Ref, is = true): [string, unknown] => ["link_items", { id: one.id, otherId: other.id, linked: is }];

  it("links, reads and unlinks, and one undo reverses it", async () => {
    const [t, e] = [await task("Find card"), await event("Dentist")];
    const first = await say(look, { tools: [link(t, e)] }, done);
    expect(results(first.asked[2])[0].body).toEqual({ saved: "linked" });
    expect(first.exchange).toMatchObject({ confirmation: null, changes: [{ action: "create", itemType: "link" }] });
    // An item seen only as a link can be unlinked without looking it up.
    const second = await say({ tools: [["get_task", { id: t.id }]] }, { tools: [link(e, t, false)] }, done);
    expect(results(second.asked[1])[0].body.links).toEqual([{ id: e.id, type: "event", title: "Dentist" }]);
    expect(await linked(t)).toEqual([]);
    await undoBatch(db, alex, second.id);
    expect(await linked(t)).toEqual(["Dentist"]);
  });

  it("adds an event with a linked task, and undoes all of it", async () => {
    const { id, exchange } = await say(
      {
        tools: [
          ["create_event", { title: "Trip", start: "2027-01-14", person: "both", visibility: "shared" }],
          ["create_task", { title: "Pack", visibility: "shared" }],
        ],
      },
      (request) => {
        const [trip, pack] = results(request).map((r) => (r.body.saved as { id: string }).id);
        return { tools: [["link_items", { id: trip, otherId: pack, linked: true }]] };
      },
      done,
    );
    expect(exchange.changes).toHaveLength(3);
    expect(await undoBatch(db, alex, id)).toMatchObject({ ok: true, skipped: [] });
    expect(await db.select().from(links).where(eq(links.householdId, alex.householdId))).toMatchObject([{ removedAt: expect.any(Date) }]);
  });

  it("won't link something Claude hasn't seen, or say that a private item exists", async () => {
    const [t, secret] = [await task("T"), await event("Surprise", { visibility: "private", person: sam.userId }, sam)];
    const { asked } = await say(look, { tools: [link(t, secret), link(t, { ...secret, id: crypto.randomUUID() }), link(t, t)] }, done);
    const [hidden, missing, self] = results(asked[2]);
    expect(hidden).toEqual(missing);
    expect([hidden.isError, self.isError]).toEqual([true, true]);
    expect(await linked(secret, sam)).toEqual([]);
  });

  it("refuses, and doesn't hold, links across more than five items", async () => {
    const all: Ref[] = [];
    for (let i = 0; i < 7; i++) all.push(await task(`T${i}`));
    const { asked, exchange } = await say(look, { tools: all.slice(1).map((other) => link(all[0], other)) }, done);
    expect(results(asked[2]).every((r) => r.isError)).toBe(true);
    expect(exchange).toMatchObject({ changes: [], confirmation: null });
    // New items count once, not again when they are linked.
    const make = (n: number): [string, unknown] => ["create_task", { title: `New ${n}`, visibility: "shared" }];
    const five = await say({ tools: [1, 2, 3, 4, 5].map(make) }, (request) => {
      const ids = results(request).map((r) => (r.body.saved as { id: string }).id);
      return { tools: ids.slice(1).map((id) => ["link_items", { id: ids[0], otherId: id, linked: true }]) };
    }, done);
    expect(results(five.asked[2]).some((r) => r.isError)).toBe(false);
  });
});

it("keeps links when an item is edited", async () => {
  const [t, e] = [await task("T"), await event("E")];
  await set(t, e);
  expect(await updateTask(db, sam, t.id, 1, { title: "T2" })).toMatchObject({ ok: true });
  expect(await linked(e)).toEqual(["T2"]);
  expect(await getEvent(db, sam, e.id)).toMatchObject({ event: { version: 1 } });
});

it("links a repeating event as a whole, and says how it repeats", async () => {
  const repeats = { every: "week", until: null } as const;
  const [t, e] = [await task("T"), await event("Piano", { repeats })];
  await set(t, e);
  expect(await listLinks(db, sam, { type: t.type, id: t.id })).toMatchObject({ links: [{ id: e.id, repeats }] });
});

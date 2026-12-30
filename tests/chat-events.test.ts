import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isKnownChange } from "@/lib/known-change";
import { clockIn, momentIn } from "@/lib/time-zone";
import { answerMessage } from "@/server/chat/answer";
import type { Ask } from "@/server/chat/claude";
import { resolveWhen } from "@/server/chat/times";
import { decide, holdChanges, listExchanges } from "@/server/data/chat";
import { createEvent, deleteEvent, getEvent, listEvents, updateEvent, type NewEvent } from "@/server/data/events";
import { createTag, listTags } from "@/server/data/tags";
import { createTask, getTask, listTasks } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { chatConfirmations } from "@/server/db/schema";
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

const HOME = "America/New_York";
const MONTH = { from: "2027-01-01", to: "2027-01-31" };
const look: Turn = { tools: [["list_events", MONTH]] };
const done: Turn = { text: "Done." };

async function say(turns: Turn[], { viewer = alex, timeZone = HOME } = {}) {
  const claude = fakeClaude(...turns);
  const id = crypto.randomUUID();
  const sent = await answerMessage({ db, claude }, viewer, { id, text: "Hello" }, timeZone, () => {});
  if (!sent.ok) throw new Error(sent.reason);
  await sent.finished;
  const [exchange] = await listExchanges(db, viewer, id);
  // The screen refuses to show a card it can't fully describe, so it must know every real one.
  expect(exchange.confirmation?.changes.every(isKnownChange) ?? true).toBe(true);
  return { id, exchange, card: exchange.confirmation, asked: claude.asked };
}
const body = (request: Ask, i = 0) => results(request)[i].body;
const error = (request: Ask, i = 0) => results(request)[i].body.error;

const at = (start: string, end: string, timeZone = HOME) => ({ allDay: false as const, start, end, timeZone });
const add = async (input: Partial<NewEvent> = {}, viewer = alex) => {
  const made = await createEvent(db, viewer, {
    title: "Dentist",
    visibility: "shared",
    person: "both",
    when: at("2027-01-14T14:00", "2027-01-14T15:00"),
    ...input,
  });
  if (!made.ok) throw new Error(made.reason);
  return made.event;
};
const all = async (viewer = alex) => {
  const found = await listEvents(db, viewer, MONTH);
  return found.ok ? found.events : [];
};
const now = async (id: string, viewer = alex) => {
  const found = await getEvent(db, viewer, id);
  return found.ok ? found.event : null;
};
const tagNames = async () => (await listTags(db, alex)).map((tag) => tag.name);
const dentist = { title: "Dentist", start: "2027-01-14T14:00", person: "other", visibility: "shared" };

describe("events from chat", () => {
  it("adds one for the other person, one hour long, in the sender's time zone", async () => {
    const { exchange, asked } = await say([{ tools: [["create_event", { ...dentist, location: "12 Example Street" }]] }, done]);
    const [event] = await all(sam);
    expect(event).toMatchObject({
      title: "Dentist",
      ownerId: alex.userId,
      person: sam.userId,
      location: "12 Example Street",
      when: { startsAt: "2027-01-14T19:00:00.000Z", endsAt: "2027-01-14T20:00:00.000Z", timeZone: HOME },
    });
    expect(exchange.changes).toMatchObject([{ action: "create", itemType: "event", source: "claude" }]);
    expect(body(asked[1]).saved).toMatchObject({ person: "Sam", start: "2027-01-14T14:00", end: "2027-01-14T15:00" });
  });

  it("says both in words, and never saves an event without saying who it is for", async () => {
    const { person: _, ...nobody } = dentist;
    const { asked } = await say([
      { tools: [["create_event", { ...dentist, person: "both" }], ["create_event", nobody], ["create_event", { ...dentist, person: "" }]] },
      look,
      done,
    ]);
    expect(error(asked[1], 1)).toMatch(/person/);
    expect(error(asked[1], 2)).toMatch(/person/);
    expect(body(asked[2]).events).toMatchObject([{ person: "both" }]);
    expect(await all()).toHaveLength(1);
  });

  it("lists only the days asked for, in the person's own time zone", async () => {
    await add({ title: "Late", when: at("2027-01-14T23:00", "2027-01-15T00:00") });
    await add({ title: "Trip", when: { allDay: true, startDate: "2027-01-12", endDate: "2027-01-14" } });
    await add({ title: "Next day", when: at("2027-01-15T00:00", "2027-01-15T01:00") });
    const titles = async (day: string, timeZone = HOME) => {
      const { asked } = await say([{ tools: [["list_events", { from: day, to: day }]] }, done], { timeZone });
      return (body(asked[1]).events as { title: string }[]).map((event) => event.title).sort();
    };
    expect(await titles("2027-01-14")).toEqual(["Late", "Trip"]);
    expect(await titles("2027-01-15")).toEqual(["Next day"]);
    expect(await titles("2027-01-15", "Asia/Tokyo")).toEqual(["Late", "Next day"]);
  });

  it("moves an event and keeps its length and the zone it was planned in", async () => {
    const call = await add({ when: at("2027-01-14T17:00", "2027-01-14T17:30", "Asia/Tokyo") });
    const { asked } = await say([look, { tools: [["update_event", { id: call.id, start: "2027-01-14T04:00" }]] }, done]);
    expect((body(asked[1]).events as unknown[])[0]).toMatchObject({ start: "2027-01-14T03:00", plannedInTimeZone: "Asia/Tokyo" });
    expect(await now(call.id)).toMatchObject({
      when: { startsAt: "2027-01-14T09:00:00.000Z", endsAt: "2027-01-14T09:30:00.000Z", timeZone: "Asia/Tokyo" },
    });
  });

  it("only changes an event it has looked at, and never over a newer edit or unread notes", async () => {
    const event = await add({ page: "Bring the form" });
    const edit = (changes: object): Turn => ({ tools: [["update_event", { id: event.id, ...changes }]] });
    const blind = await say([edit({ title: "New" }), done]);
    expect(error(blind.asked[1])).toMatch(/Look the event up first/);
    const { asked } = await say([
      look,
      edit({ notes: "Gone" }),
      async () => {
        await updateEvent(db, sam, event.id, event.version, { title: "Orthodontist" });
        return { tools: [["update_event", { id: event.id, title: "Checkup" }]] };
      },
      done,
    ]);
    expect(error(asked[2])).toMatch(/already has notes/);
    expect(body(asked[3])).toMatchObject({ latest: { title: "Orthodontist" } });
    expect(await now(event.id)).toMatchObject({ title: "Orthodontist", page: "Bring the form" });
  });

  it("doesn't take a task's ID for an event, or the other way round", async () => {
    const event = await add();
    const task = await createTask(db, alex, { title: "Milk", visibility: "shared" });
    if (!task.ok) throw new Error(task.reason);
    const { asked } = await say([
      { tools: [["list_events", MONTH], ["list_tasks", {}]] },
      { tools: [["update_event", { id: task.task.id, title: "X" }], ["delete_task", { id: event.id }]] },
      done,
    ]);
    expect(results(asked[2]).every((r) => r.isError)).toBe(true);
  });

  it("passes on the ordinary rules as errors", async () => {
    const theirs = await add({ title: "Gym" }, sam);
    const { asked } = await say([
      look,
      {
        tools: [
          ["create_event", { ...dentist, visibility: "private" }],
          ["create_event", { ...dentist, end: "2027-01-14T13:00" }],
          ["create_event", { ...dentist, start: "2027-02-30" }],
          ["create_event", { ...dentist, end: "2027-01-15" }],
          ["create_event", { ...dentist, timeZone: "Mars/Base" }],
          ["update_event", { id: theirs.id, visibility: "private", person: "me" }],
        ],
      },
      done,
    ]);
    expect(results(asked[2]).map((r) => r.isError)).toEqual(Array(6).fill(true));
    expect(results(asked[2]).map((r) => r.body.error)).toEqual([
      expect.stringMatching(/has to be shared/),
      expect.stringMatching(/end after it starts/),
      expect.stringMatching(/has to exist/),
      expect.stringMatching(/same form/),
      expect.stringMatching(/time zone isn't known/),
      expect.stringMatching(/Only the item's owner/),
    ]);
    expect(await all()).toHaveLength(1);
  });

  it("never shows or changes the other person's private events", async () => {
    const secret = await add({ title: "Surprise party", visibility: "private", person: sam.userId }, sam);
    const { asked, exchange } = await say([
      { tools: [["list_events", MONTH], ["get_event", { id: secret.id }], ["get_event", { id: crypto.randomUUID() }]] },
      { tools: [["update_event", { id: secret.id, title: "Seen" }], ["delete_event", { id: secret.id }]] },
      done,
    ]);
    expect(JSON.stringify(asked)).not.toContain("Surprise party");
    expect(results(asked[1])[1]).toEqual(results(asked[1])[2]);
    expect(exchange).toMatchObject({ changes: [], confirmation: null });
    expect(await now(secret.id, sam)).toEqual(secret);
  });

  it("holds deleting and sharing, and counts tasks and events together", async () => {
    const [shared, secret] = [await add(), await add({ title: "Gift", visibility: "private", person: alex.userId })];
    const { card } = await say([
      look,
      { tools: [["delete_event", { id: shared.id }], ["update_event", { id: secret.id, visibility: "shared", person: "both" }]] },
      done,
    ]);
    expect(card!.changes).toMatchObject([
      { type: "event", action: "delete", title: "Dentist" },
      { type: "event", action: "update", title: "Gift" },
    ]);
    expect(await now(secret.id, sam)).toBeNull();
    expect(await decide(db, alex, card!.id, true)).toMatchObject({ ok: true, refused: [] });
    expect((await all(sam)).map((e) => e.title)).toEqual(["Gift"]);

    const task = (i: number): [string, unknown] => ["create_task", { title: `T${i}`, visibility: "shared" }];
    const six = await say([{ tools: [task(1), task(2), task(3), ["create_event", dentist], ["create_event", dentist], ["create_event", dentist]] }, done]);
    expect(six.card!.changes).toHaveLength(6);
    expect(six.exchange.changes).toEqual([]);
  });

  it("undoes tasks and events from one message together", async () => {
    const { id } = await say([{ tools: [["create_event", dentist], ["create_task", { title: "Find card", visibility: "shared" }]] }, done]);
    expect(await undoBatch(db, alex, id)).toMatchObject({ ok: true, skipped: [] });
    expect([await all(), await listTasks(db, alex)]).toEqual([[], []]);
  });
});

describe("a tag that doesn't exist", () => {
  const withTag = (more = {}): Turn => ({ tools: [["create_event", { ...dentist, newTags: ["Health"], ...more }]] });

  it("saves the event, and creates the tag only after the button is pressed", async () => {
    const { card, asked, id } = await say([withTag(), done]);
    const [event] = await all();
    expect(event.tagIds).toEqual([]);
    expect(await tagNames()).toEqual([]);
    expect(body(asked[1])).toMatchObject({ saved: { title: "Dentist" }, waiting: expect.stringMatching(/Health doesn't exist yet/) });
    expect(card).toMatchObject({ status: "pending", changes: [{ type: "event", action: "tag", newTags: ["Health"], title: "Dentist" }] });

    // Saying yes in words changes nothing.
    await say([look, { tools: [["update_event", { id: event.id, newTags: ["Health"] }]] }, done]);
    expect(await tagNames()).toEqual([]);

    expect(await decide(db, alex, card!.id, true)).toEqual({ ok: true, status: "approved", refused: [] });
    const [tag] = await listTags(db, sam);
    expect(tag.name).toBe("Health");
    expect((await now(event.id))!.tagIds).toEqual([tag.id]);
    // One undo still covers the event and its tag.
    expect(await undoBatch(db, alex, id)).toMatchObject({ undone: [event.id], skipped: [] });
    expect(await all()).toEqual([]);
  });

  it("keeps the event and creates nothing when declined", async () => {
    const { card } = await say([withTag(), done]);
    await decide(db, alex, card!.id, false);
    expect(await tagNames()).toEqual([]);
    expect(await all()).toHaveLength(1);
  });

  it("explains an unknown name in tags, and uses one that turns out to exist straight away", async () => {
    await createTag(db, alex, { name: "Health", color: "green" });
    const { asked, card } = await say([
      { tools: [["create_event", { ...dentist, tags: ["Healthy"] }], ["create_event", { ...dentist, newTags: [" health "] }]] },
      done,
    ]);
    expect(error(asked[1])).toMatch(/No such tag: Healthy\. Existing tags: Health\. .*newTags/);
    expect(body(asked[1], 1)).toMatchObject({ saved: { tags: ["Health"] } });
    expect(card).toBeNull();
    expect(await tagNames()).toEqual(["Health"]);
  });

  it("keeps the tags an item already has, including ones added while it waited", async () => {
    const make = async (name: string) => {
      const made = await createTag(db, alex, { name, color: "teal" });
      if (!made.ok) throw new Error(made.reason);
      return made.tag.id;
    };
    const [first, second] = [await make("Family"), await make("Later")];
    const event = await add({ tagIds: [first] });
    const { card } = await say([look, { tools: [["update_event", { id: event.id, title: "Checkup", newTags: ["Health"] }]] }, done]);
    expect(await now(event.id)).toMatchObject({ title: "Checkup", tagIds: [first] });
    await updateEvent(db, sam, event.id, event.version + 1, { tagIds: [first, second], title: "Sam's title" });
    await decide(db, alex, card!.id, true);
    const after = (await now(event.id))!;
    expect(after.title).toBe("Sam's title");
    const names = (await listTags(db, alex)).filter((tag) => after.tagIds.includes(tag.id)).map((tag) => tag.name);
    expect(names).toEqual(["Family", "Health", "Later"]);
  });

  it("creates one tag for several items, whatever the capitals, and reuses one made meanwhile", async () => {
    const { card } = await say([
      { tools: [["create_event", { ...dentist, newTags: ["Garden"] }], ["create_task", { title: "Weed", visibility: "shared", newTags: ["garden"] }]] },
      done,
    ]);
    await createTag(db, sam, { name: "GARDEN", color: "green" });
    expect(await decide(db, alex, card!.id, true)).toMatchObject({ refused: [] });
    const [tag, ...others] = await listTags(db, alex);
    expect([tag.name, others]).toEqual(["GARDEN", []]);
    expect([(await all())[0].tagIds, (await listTasks(db, alex))[0].tagIds]).toEqual([[tag.id], [tag.id]]);
  });

  it("doesn't leave a tag behind if the item is gone, or list the same tag twice", async () => {
    const { card } = await say([
      withTag(),
      look,
      (request) => ({ tools: [["update_event", { id: (body(request).events as { id: string }[])[0].id, newTags: ["health"] }]] }),
      done,
    ]);
    expect(card!.changes).toHaveLength(1);
    const [event] = await all();
    await deleteEvent(db, sam, event.id);
    expect(await decide(db, alex, card!.id, true)).toMatchObject({ refused: [{ index: 0, reason: "not_found" }] });
    expect(await tagNames()).toEqual([]);
  });

  it("saves nothing if the name can't be used", async () => {
    const { asked, card } = await say([{ tools: [["create_event", { ...dentist, newTags: ["x".repeat(41)] }], ["create_event", { ...dentist, newTags: [" "] }]] }, done]);
    expect(results(asked[1]).every((r) => r.isError)).toBe(true);
    expect([card, await all()]).toEqual([null, []]);
  });

  it("holds the whole change with its tag when the change has to wait anyway", async () => {
    const secret = await add({ visibility: "private", person: alex.userId });
    const { card } = await say([look, { tools: [["update_event", { id: secret.id, visibility: "shared", newTags: ["Health"] }]] }, done]);
    expect(card!.changes).toMatchObject([{ action: "update", newTags: ["Health"] }]);
    await decide(db, alex, card!.id, true);
    expect((await now(secret.id, sam))!.tagIds).toHaveLength(1);
  });
});

it("still shows and applies a card saved before events existed", async () => {
  const task = await createTask(db, alex, { title: "Old", visibility: "shared" });
  if (!task.ok) throw new Error(task.reason);
  const { id } = await say([done]);
  await holdChanges(db, alex, id, []);
  const changes = [
    { action: "update" as const, taskId: task.task.id, version: 1, changes: { title: "Older" } },
    { action: "complete" as const, taskId: task.task.id, completed: true },
    { action: "create" as const, input: { title: "Made", visibility: "shared" } },
  ];
  await db.update(chatConfirmations).set({ changes }).where(eq(chatConfirmations.messageId, id));
  const [{ confirmation }] = await listExchanges(db, alex, id);
  expect(confirmation!.changes).toMatchObject([{ type: "task", title: "Old" }, { type: "task" }, { title: "Made" }]);
  expect(await decide(db, alex, confirmation!.id, true)).toMatchObject({ refused: [] });
  const found = await getTask(db, alex, task.task.id);
  expect(found).toMatchObject({ task: { title: "Older", completedAt: expect.any(String) } });
  expect(await listTasks(db, alex)).toHaveLength(2);
});

describe("times", () => {
  it("finds the same moment as Postgres, also when the clocks skip an hour", async () => {
    for (const zone of [HOME, "Asia/Tokyo", "Asia/Kolkata", "Australia/Lord_Howe", "Europe/London", "UTC"]) {
      for (const clock of ["2027-01-14T14:00", "2027-07-14T00:00", "2027-03-14T02:30", "2027-03-14T03:30", "2027-03-28T01:30", "2027-10-03T02:15", "2027-12-31T23:45"]) {
        const saved = await add({ when: at(clock, "2028-01-02T00:00", zone) });
        const moment = momentIn(clock, zone);
        expect([zone, clock, moment]).toEqual([zone, clock, saved.when.allDay ? "" : saved.when.startsAt]);
        await deleteEvent(db, alex, saved.id);
      }
    }
  });

  it("fills in what Claude left out", () => {
    const timed = (start: string, end: string, timeZone = HOME) => ({
      allDay: false as const,
      startsAt: momentIn(start, timeZone),
      endsAt: momentIn(end, timeZone),
      timeZone,
    });
    const before = timed("2027-01-14T14:00", "2027-01-14T14:45");
    expect(resolveWhen({ start: "2027-01-14" }, HOME)).toEqual({ allDay: true, startDate: "2027-01-14", endDate: "2027-01-14" });
    expect(resolveWhen({ start: "2027-01-20T09:00" }, HOME, before)).toMatchObject({ end: "2027-01-20T09:45" });
    expect(resolveWhen({ end: "2027-01-14T16:00" }, HOME, before)).toMatchObject({ start: "2027-01-14T14:00", end: "2027-01-14T16:00" });
    expect(resolveWhen({ start: "2027-01-14" }, HOME, before)).toMatchObject({ allDay: true, endDate: "2027-01-14" });
    // Over a clock change, one hour on the clock stays one hour on the clock.
    expect(resolveWhen({ start: "2027-03-13T23:30" }, HOME)).toMatchObject({ end: "2027-03-14T00:30" });
    // "5 PM in Tokyo", said from New York.
    expect(resolveWhen({ start: "2027-01-14T17:00", timeZone: "Asia/Tokyo" }, HOME)).toMatchObject({ start: "2027-01-14T17:00", timeZone: "Asia/Tokyo" });
    expect(clockIn(momentIn("2027-01-14T17:00", "Asia/Tokyo"), HOME)).toBe("2027-01-14T03:00");
  });
});

it("doesn't change or delete a repeating event yet, or put it on a card", async () => {
  const when = { allDay: false, start: "2027-01-05T16:00", end: "2027-01-05T17:00", timeZone: HOME } as const;
  const piano = { title: "Piano", visibility: "shared", person: "both", when, repeats: { every: "week", until: null } } as const;
  const made = await createEvent(db, alex, piano);
  if (!made.ok) throw new Error(made.reason);
  const { id } = made.event;
  const { asked, exchange } = await say([
    look,
    { tools: [["update_event", { id, title: "x" }], ["delete_event", { id }], ["update_event", { id, newTags: ["Music"] }]] },
    done,
  ]);
  for (const i of [0, 1, 2]) expect(body(asked[2], i)).toMatchObject({ error: expect.stringContaining("repeats") });
  expect(exchange).toMatchObject({ changes: [], confirmation: null });
});

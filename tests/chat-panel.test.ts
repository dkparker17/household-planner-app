import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatClient, readEvents } from "@/lib/chat-client";
import {
  approveLabel,
  describeActivity,
  describeHeld,
  explainRefused,
  explainSkipped,
  listed,
  summarize,
} from "@/lib/chat-words";
import { isKnownChange } from "@/lib/known-change";
import type { Activity, ChatEvent, Confirmation, Exchange, Member, Tag } from "@/server/data";
import { page } from "./helpers/page";

type Held = Exclude<Confirmation["changes"][number], { type: "dashboard" }>;

const members: Member[] = [
  { id: "a", name: "Alex Example", color: "teal", isViewer: true },
  { id: "s", name: "Sam Example", color: "coral", isViewer: false },
];
const tags: Tag[] = [{ id: "t1", name: "Errands", color: "teal" }];
const known = { members, tags, today: "2026-12-29" };

let next = 0;
const entry = (action: Activity["action"], itemId = "1", more: Partial<Activity> = {}): Activity => ({
  id: String((next += 1)),
  actorId: "a",
  source: "claude",
  action,
  itemType: "task",
  itemId,
  title: `Task ${itemId}`,
  changed: [],
  dates: [],
  createdAt: "2026-12-29T12:00:00Z",
  ...more,
});

describe("reading the answer as it arrives", () => {
  const events: ChatEvent[] = [{ type: "text", text: "Café 🎉\nnext" }, { type: "changed" }, { type: "done", exchange: null }];
  const bytes = new TextEncoder().encode(events.map((e) => `${JSON.stringify(e)}\n`).join(""));

  it.each([1, 2, 3, 7, 1000])("gives the same events in pieces of %i bytes", async (size) => {
    const heard: ChatEvent[] = [];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
        controller.close();
      },
    });
    await readEvents(body, (event) => heard.push(event));
    expect(heard).toEqual(events);
  });
});

describe("sending", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answerWith = (response: () => Response | Promise<Response>) => vi.stubGlobal("fetch", vi.fn(async () => response()));

  it("counts a connection that drops partway as sent, because the server carries on", async () => {
    answerWith(() => {
      let sent = false;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent) return controller.error(new Error("gone"));
          sent = true;
          controller.enqueue(new TextEncoder().encode('{"type":"text","text":"Hel"}\n'));
        },
      });
      return new Response(body, { headers: { "content-type": "application/x-ndjson" } });
    });
    const heard: ChatEvent[] = [];
    expect(await chatClient.send("id", "Hi", (e) => heard.push(e))).toBeNull();
    expect(heard).toEqual([{ type: "text", text: "Hel" }]);
  });

  it("returns a refusal, and throws when the message may not have arrived", async () => {
    answerWith(() => Response.json({ ok: false, reason: "busy" }, { status: 409 }));
    expect(await chatClient.send("id", "Hi", () => {})).toEqual({ ok: false, reason: "busy" });
    answerWith(() => new Response("<html>", { status: 502, headers: { "content-type": "text/html" } }));
    await expect(chatClient.send("id", "Hi", () => {})).rejects.toThrow("502");
    answerWith(() => Promise.reject(new TypeError("offline")));
    await expect(chatClient.send("id", "Hi", () => {})).rejects.toThrow("offline");
  });
});

describe("what a message changed", () => {
  const lines = (...changes: Activity[]) => summarize(changes, "2026-12-29").map((l) => `${l.undone ? "(undone) " : ""}${l.what}`);

  it("gives one line per task, in total", () => {
    expect(
      lines(
        entry("create", "1"),
        entry("update", "1", { changed: ["title"] }),
        entry("update", "2", { changed: ["dueDate"] }),
        entry("update", "2", { changed: ["dueDate", "tagIds"] }),
        entry("complete", "2"),
        entry("complete", "3"),
        entry("delete", "3"),
      ),
    ).toEqual(["Added", "Changed due date and tags, Completed", "Deleted"]);
  });

  it("says linked and unlinked for links", () => {
    const link = { itemType: "link" as const, title: "Dentist and Find card" };
    expect(lines(entry("create", "1", link))).toEqual(["Linked"]);
    expect(lines(entry("delete", "1", link))).toEqual(["Unlinked"]);
    expect(lines(entry("create", "1", link), entry("undo", "1", link))).toEqual(["(undone) Linked"]);
  });

  it("marks a task undone, unless something was approved after the undo", () => {
    expect(lines(entry("create", "1"), entry("undo", "1"))).toEqual(["(undone) Added"]);
    expect(lines(entry("update", "1", { changed: ["title"] }), entry("undo", "1"), entry("delete", "1"))).toEqual(["Deleted"]);
  });

  it("says which tasks an undo left alone", () => {
    const exchange = { changes: [entry("update", "1"), entry("update", "2")] } as Exchange;
    expect(explainSkipped(exchange, [])).toBe("");
    expect(explainSkipped(exchange, [{ id: "1", latest: { title: "Renamed" } }, { id: "2", latest: null }, { id: "9", latest: null }])).toBe(
      "Left as it is, because it changed since: “Renamed”, “Task 2” and an item that’s no longer available.",
    );
  });
});

describe("what the button will do", () => {
  const zone = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = "America/Chicago";
  });
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  const change = (changes: Record<string, unknown>, title: string | null = "Milk"): Held => ({
    type: "task",
    action: "update",
    id: "1",
    version: 1,
    changes,
    title,
  });
  const say = (held: Held) => {
    const { what, details } = describeHeld(held, known);
    return [what, ...details].join(" | ");
  };

  it("shows every new value", () => {
    expect(say(change({ title: "Oat milk", dueDate: null, assigneeId: "s", priority: "high", tagIds: ["t1"], page: page("x") }))).toBe(
      "Change “Milk” | New title: “Oat milk” | No due date | For Sam | High priority | Tags: Errands | Replace the notes",
    );
    expect(say(change({ page: [], tagIds: [], assigneeId: null, visibility: "private" }))).toBe(
      "Change “Milk” | For nobody in particular | No tags | Clear the notes | Hidden from Sam",
    );
    expect(say(change({ assigneeId: "both" }))).toBe("Change “Milk” | For both of you");
    expect(say({ type: "task", action: "create", input: { title: "Gift", visibility: "private", dueDate: "2026-12-31" }, title: "Gift" })).toMatch(
      /^Add “Gift” \| Private \| Due .*31/,
    );
  });

  it("shows what an edit would write in the notes, and how much it would take out", () => {
    const edits = [
      { action: "insert_after", id: null, blocks: page("- [ ] Eggs\n- [ ] Flour") },
      { action: "replace", id: "t1", blocks: page("**Oat** milk") },
      { action: "remove", id: "t2", blocks: [] },
      { action: "remove", id: "t3", blocks: [] },
    ];
    expect(say(change({ edits }))).toBe(
      "Change “Milk” | Add to the notes: “Eggs, Flour” | Change 1 part of the notes to: “Oat milk” | Remove 2 parts of the notes",
    );
  });

  it("calls a note's page its text, and shows how it begins", () => {
    const note = (changes: Record<string, unknown>): Held => ({ ...change(changes, "Wifi"), type: "note" }) as Held;
    const add: Held = { type: "note", action: "create", input: { title: "Wifi", visibility: "shared", page: page("- one\n- two") }, title: "Wifi" };
    expect(say(add)).toBe("Add “Wifi” | Shared | Text: “one, two”");
    expect(say(note({ edits: [{ action: "remove", id: "t2", blocks: [] }] }))).toBe("Change “Wifi” | Remove 1 part of the text");
    expect(say(note({ visibility: "shared" }))).toBe("Share “Wifi” with Sam");
    expect(say({ type: "note", action: "delete", id: "1", title: null })).toBe("Delete a note that’s no longer available");
    expect(approveLabel([add])).toBe("Add note");
    expect([add, note({ edits: [] })].every(isKnownChange)).toBe(true);
    expect(isKnownChange(note({ dueDate: null }))).toBe(false);
  });

  it("makes sharing and deleting plain", () => {
    expect(say(change({ visibility: "shared", title: "Ideas" }))).toBe("Share “Milk” with Sam | New title: “Ideas”");
    expect(say({ type: "task", action: "delete", id: "1", title: "Milk" })).toBe("Delete “Milk”");
    expect(say({ type: "task", action: "delete", id: "1", title: null })).toBe("Delete a task that’s no longer available");
    expect(say({ type: "task", action: "complete", id: "1", completed: false, title: "Milk" })).toBe("Mark “Milk” as not done");
  });

  it("names the button after what it does", () => {
    const remove: Held = { type: "task", action: "delete", id: "1", title: "Milk" };
    expect(approveLabel([remove])).toBe("Delete task");
    expect(approveLabel([remove, remove])).toBe("Delete 2 tasks");
    expect(approveLabel([change({ visibility: "shared" })])).toBe("Share task");
    expect(approveLabel([remove, change({ title: "x" })])).toBe("Approve 2 changes");
  });

  it("spells out an event: day, time, who it is for and where", () => {
    const add = (input: Record<string, unknown>): Held => ({ type: "event", action: "create", input, title: "Dentist" });
    const timed = { allDay: false, start: "2027-01-14T14:00", end: "2027-01-14T15:00", timeZone: "America/Chicago" };
    expect(say(add({ visibility: "shared", person: "s", when: timed, location: "12 Example Street" })).replace(/\s/g, " ")).toMatch(
      /^Add “Dentist” \| Shared \| .*14.*, 2:00.+3:00.PM \| For Sam \| At 12 Example Street$/,
    );
    expect(say(add({ visibility: "shared", person: "both", when: { ...timed, start: "2027-01-15T05:00", end: "2027-01-15T06:00", timeZone: "Asia/Tokyo" } }))).toMatch(
      /2:00.*PM \(.*5:00.AM in Tokyo\) \| For both of you$/,
    );
    expect(say(add({ visibility: "private", person: "a", when: { allDay: true, startDate: "2027-01-14", endDate: "2027-01-14" } }))).toMatch(
      /Private \| .*14.*, all day \| For you$/,
    );
    expect(say({ type: "event", action: "delete", id: "1", title: null })).toBe("Delete an event that’s no longer available");
  });

  it("says a new tag will be created, and who can see it", () => {
    const tag = (...newTags: string[]): Held => ({ type: "event", action: "tag", id: "1", newTags, title: "Dentist" });
    expect(say(tag("Health"))).toBe("Create the tag “Health” for “Dentist” | Sam can see every tag’s name");
    expect(approveLabel([tag("Health")])).toBe("Create tag");
    expect(approveLabel([tag("Health"), { ...tag("health"), type: "task" }])).toBe("Create tag");
    expect(approveLabel([tag("Health", "Teeth")])).toBe("Create 2 tags");
    expect(say({ ...change({ title: "Oat milk" }), newTags: ["Food"] } as Held)).toBe(
      "Change “Milk” | New title: “Oat milk” | New tag: Food",
    );
  });

  it("only offers to approve what it can fully describe", () => {
    const from = (held: object) => isKnownChange({ type: "event", id: "1", title: "Dentist", ...held } as Held);
    const allDay = { allDay: true, startDate: "2027-01-14", endDate: "2027-01-14" };
    expect(from({ action: "delete" })).toBe(true);
    expect(from({ action: "tag", newTags: ["Health"] })).toBe(true);
    expect(from({ action: "update", version: 1, changes: { when: allDay }, newTags: ["Health"] })).toBe(true);
    // Made by a newer version: a new kind, or a familiar one that says more than this page can show.
    expect(from({ action: "merge" })).toBe(false);
    expect(from({ action: "toString" })).toBe(false);
    expect(from({ action: "delete", type: "dashboard" })).toBe(false);
    expect(from({ action: "delete", onlyDate: "2027-01-14" })).toBe(false);
    expect(from({ action: "update", version: 1, changes: { repeats: "weekly" } })).toBe(false);
    expect(from({ action: "update", version: 1, changes: { when: { ...allDay, until: null } } })).toBe(false);
    expect(from({ action: "update", version: 1, changes: null })).toBe(false);
  });

  it("names a mix of tasks and events as items", () => {
    const remove = (type: "task" | "event"): Held => ({ type, action: "delete", id: "1", title: "x" });
    expect(approveLabel([remove("event")])).toBe("Delete event");
    expect(approveLabel([remove("event"), remove("task")])).toBe("Delete 2 items");
  });

  it("says which approved changes couldn't be made", () => {
    expect(explainRefused([change({}), change({}, null)], [])).toBe("");
    expect(explainRefused([change({}), change({}, null)], [{ index: 0, reason: "conflict" }, { index: 1, reason: "not_found" }])).toBe(
      "Not done: “Milk” (changed since) and a task that’s no longer available.",
    );
  });
});

describe("the activity list", () => {
  const say = (e: Activity) => {
    const { who, did, detail } = describeActivity(e, members, "2026-12-29");
    return `${who} ${did}${detail && ` (${detail})`}`;
  };

  it("says who did it, and when it was Claude for someone", () => {
    expect(say(entry("create"))).toBe("Claude, for you, added");
    expect(say(entry("complete", "1", { actorId: "s" }))).toBe("Claude, for Sam, completed");
    expect(say(entry("update", "1", { actorId: "s", source: "user", changed: ["dueDate", "visibility"] }))).toBe(
      "Sam changed (due date and who can see it)",
    );
    expect(say(entry("undo", "1", { source: "user" }))).toBe("You undid a change to");
  });

  it("names the dates of a repeating event that changed on their own", () => {
    const dates = [{ date: "2026-12-31", deleted: false }];
    const about = (more: Partial<Activity>) => say(entry("update", "1", { source: "user", changed: ["dates"], ...more }));
    expect(about({ dates })).toMatch(/^You changed \(only .*Dec 31\)$/);
    expect(about({ dates: [{ ...dates[0], deleted: true }] })).toMatch(/^You deleted \(only .*Dec 31\)$/);
    // Changing all of them can reset some, which isn't worth a mention.
    expect(about({ dates, changed: ["dates", "repeats", "repeatUntil"] })).toBe("You changed (how it repeats)");
  });

  it("names each kind of event change once, however many fields it touched", () => {
    const changed = ["allDay", "endDate", "endsAt", "startDate", "startsAt", "timeZone", "personId"];
    expect(say(entry("update", "1", { source: "user", itemType: "event", changed }))).toBe("You changed (time and person)");
  });
});

it("joins words naturally", () => {
  expect([listed([]), listed(["a"]), listed(["a", "b"]), listed(["a", "b", "c"])]).toEqual(["", "a", "a and b", "a, b and c"]);
});

describe("cards for repeating events", () => {
  const weekly = { every: "week", until: null } as const;
  const about = { when: { allDay: true, startDate: "2027-01-12", endDate: "2027-01-12" }, repeats: weekly } as const;
  const one = { dates: { scope: "one", date: "2027-01-12" }, about } as const;
  const all = { dates: { scope: "all", date: "2027-01-12" }, about } as const;
  const base = { type: "event", id: "1", title: "Piano" } as const;
  const remove = (more: object) => ({ ...base, action: "delete", ...more }) as Held;
  const change = (changes: object, more: object) => ({ ...base, action: "update", version: 1, changes, ...more }) as Held;
  const say = (held: Held) => {
    expect(isKnownChange(held)).toBe(true);
    const { what, details } = describeHeld(held, known);
    return [what, ...details].join(" | ");
  };

  it("says exactly which dates deleting affects, on the button too", () => {
    expect(say(remove(one))).toMatch(/^Delete “Piano” \| Only .*Jan 12.*all day$/);
    expect(say(remove(all))).toBe("Delete “Piano” | All dates, including past ones (every week)");
    expect(say(remove({}))).toBe("Delete “Piano”");
    expect(approveLabel([remove(one)])).toBe("Delete this date");
    expect(approveLabel([remove(all)])).toBe("Delete all dates");
    expect(approveLabel([remove(one), remove(one)])).toBe("Delete 2 dates");
    expect(approveLabel([remove(one), remove(all)])).toBe("Delete 2 events");
    expect(approveLabel([remove({})])).toBe("Delete event");
  });

  it("says what is reset, how the others move, and how it will repeat", () => {
    const when = { allDay: true, startDate: "2027-01-13", endDate: "2027-01-13" };
    expect(say(change({ when }, { ...all, resets: 2 }))).toMatch(
      /All dates, including past ones .*\| 2 dates changed or deleted separately will be reset \| .*Jan 12.* becomes .*Jan 13.*, and the others move by as much$/,
    );
    expect(say(change({ repeats: { every: "month", until: null } }, all))).toMatch(/\| Every month$/);
    expect(say(change({ repeats: null }, all))).toMatch(/\| Stops repeating$/);
    const input = { title: "Piano", visibility: "shared", person: "both", when, repeats: weekly };
    expect(say({ type: "event", action: "create", input, title: "Piano" })).toMatch(/Every week/);
  });

  it("doesn't offer to approve dates or patterns it doesn't know", () => {
    expect(isKnownChange(remove({ dates: { scope: "later", date: "2027-01-12" } }))).toBe(false);
    expect(isKnownChange(remove({ dates: { scope: "one", date: "2027-01-12", until: "x" } }))).toBe(false);
    expect(isKnownChange(change({ repeats: { every: "fortnight", until: null } }, all))).toBe(false);
    expect(isKnownChange(change({ repeats: { ...weekly, skip: 1 } }, all))).toBe(false);
  });

  it("sums up the dates one message changed", () => {
    const at = (date: string, deleted = false) => entry("update", "1", { changed: ["dates"], dates: [{ date, deleted }] });
    const lines = (...changes: Activity[]) => summarize(changes, "2026-12-29").map((line) => line.what);
    expect(lines(at("2026-12-30"), at("2026-12-31", true))[0]).toMatch(/^Changed .*Dec 30, Deleted .*Dec 31$/);
    expect(lines(at("2026-12-30"), at("2026-12-30", true))[0]).toMatch(/^Deleted .*Dec 30$/);
  });
});

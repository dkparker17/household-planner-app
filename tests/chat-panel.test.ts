import { afterEach, describe, expect, it, vi } from "vitest";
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
import type { Activity, ChatEvent, Confirmation, Exchange, Member, Tag } from "@/server/data";

type Held = Confirmation["changes"][number];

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
  const lines = (...changes: Activity[]) => summarize(changes).map((l) => `${l.undone ? "(undone) " : ""}${l.what}`);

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

  it("marks a task undone, unless something was approved after the undo", () => {
    expect(lines(entry("create", "1"), entry("undo", "1"))).toEqual(["(undone) Added"]);
    expect(lines(entry("update", "1", { changed: ["title"] }), entry("undo", "1"), entry("delete", "1"))).toEqual(["Deleted"]);
  });

  it("says which tasks an undo left alone", () => {
    const exchange = { changes: [entry("update", "1"), entry("update", "2")] } as Exchange;
    expect(explainSkipped(exchange, [])).toBe("");
    expect(explainSkipped(exchange, [{ id: "1", latest: { title: "Renamed" } }, { id: "2", latest: null }, { id: "9", latest: null }])).toBe(
      "Left as it is, because it changed since: “Renamed”, “Task 2” and a task that’s no longer available.",
    );
  });
});

describe("what the button will do", () => {
  const change = (changes: Record<string, unknown>, title: string | null = "Milk"): Held => ({
    action: "update",
    taskId: "1",
    version: 1,
    changes,
    title,
  });
  const say = (held: Held) => {
    const { what, details } = describeHeld(held, known);
    return [what, ...details].join(" | ");
  };

  it("shows every new value", () => {
    expect(say(change({ title: "Oat milk", dueDate: null, assigneeId: "s", priority: "high", tagIds: ["t1"], notes: "x" }))).toBe(
      "Change “Milk” | New title: “Oat milk” | No due date | For Sam | High priority | Tags: Errands | Replace the notes",
    );
    expect(say(change({ notes: "", tagIds: [], assigneeId: null, visibility: "private" }))).toBe(
      "Change “Milk” | For nobody in particular | No tags | Clear the notes | Hidden from Sam",
    );
    expect(say(change({ assigneeId: "both" }))).toBe("Change “Milk” | For both of you");
    expect(say({ action: "create", input: { title: "Gift", visibility: "private", dueDate: "2026-12-31" }, title: "Gift" })).toMatch(
      /^Add “Gift” \| Private \| Due .*31/,
    );
  });

  it("makes sharing and deleting plain", () => {
    expect(say(change({ visibility: "shared", title: "Ideas" }))).toBe("Share “Milk” with Sam | New title: “Ideas”");
    expect(say({ action: "delete", taskId: "1", title: "Milk" })).toBe("Delete “Milk”");
    expect(say({ action: "delete", taskId: "1", title: null })).toBe("Delete a task that’s no longer available");
    expect(say({ action: "complete", taskId: "1", completed: false, title: "Milk" })).toBe("Mark “Milk” as not done");
  });

  it("names the button after what it does", () => {
    const remove: Held = { action: "delete", taskId: "1", title: "Milk" };
    expect(approveLabel([remove])).toBe("Delete task");
    expect(approveLabel([remove, remove])).toBe("Delete 2 tasks");
    expect(approveLabel([change({ visibility: "shared" })])).toBe("Share task");
    expect(approveLabel([remove, change({ title: "x" })])).toBe("Approve 2 changes");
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
    const { who, did, detail } = describeActivity(e, members);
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

  it("names each kind of event change once, however many fields it touched", () => {
    const changed = ["allDay", "endDate", "endsAt", "startDate", "startsAt", "timeZone", "personId"];
    expect(say(entry("update", "1", { source: "user", itemType: "event", changed }))).toBe("You changed (time and person)");
  });
});

it("joins words naturally", () => {
  expect([listed([]), listed(["a"]), listed(["a", "b"]), listed(["a", "b", "c"])]).toEqual(["", "a", "a and b", "a, b and c"]);
});

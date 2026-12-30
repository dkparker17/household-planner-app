import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approveLabel, explainRefused } from "@/lib/chat-words";
import { isKnownChange } from "@/lib/known-change";
import { describeRework, type HeldRework } from "@/lib/plan-words";
import { fromMarkdownText } from "@/server/page/markdown";
import { answerMessage } from "@/server/chat/answer";
import type { Ask } from "@/server/chat/claude";
import { decide, listExchanges } from "@/server/data/chat";
import { createDashboard, getDashboard, listContents, listDashboards, updateDashboard } from "@/server/data/dashboards";
import { createEvent, getEvent } from "@/server/data/events";
import { createTag, listTags } from "@/server/data/tags";
import { createTask, getTask, listTasks, setTaskCompleted, updateTask, type NewTask } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import type { Database } from "@/server/db/types";
import type { Block } from "@/lib/page";
import { fakeClaude, results, type Turn } from "./helpers/claude";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";

let db: Database;
let alex: Viewer;
let sam: Viewer;
/** The dashboard being reworked, a sub-dashboard of it, and one task in each. */
let exam: string;
let week: string;
let read: string;
let quiz: string;

const live = (type: string, props: object) => ({ id: "live1", type, props, children: [] }) as unknown as Block;
const TASKS_BLOCK = { from: "here", tag: "", person: "", dates: "any", byDay: true };
async function dashboard(title: string, more: object = {}, viewer = alex) {
  const made = await createDashboard(db, viewer, { title, visibility: "shared", ...more });
  if (!made.ok) throw new Error(made.reason);
  return made.dashboard.id;
}
async function task(title: string, more: Partial<NewTask> = {}, viewer = alex) {
  const made = await createTask(db, viewer, { title, visibility: "shared", ...more });
  if (!made.ok) throw new Error(made.reason);
  return made.task.id;
}
async function event(title: string, more: object = {}) {
  const when = { allDay: true, startDate: "2027-01-20", endDate: "2027-01-20" } as const;
  const made = await createEvent(db, alex, { title, visibility: "shared", person: alex.userId, when, ...more });
  if (!made.ok) throw new Error(made.reason);
  return made.event.id;
}

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [alex, sam] = await addHousehold(db, "Alex Example", "Sam Example");
  exam = await dashboard("Exam", { goal: "Pass", page: [...fromMarkdownText("## Plan\n\nStudy daily."), live("taskList", TASKS_BLOCK)] });
  week = await dashboard("Week one", { parentId: exam });
  read = await task("Read chapter 1", { dashboardId: exam, dueDate: "2027-01-06" });
  quiz = await task("Quiz", { dashboardId: week });
});

const ZONE = "America/New_York";
const NOW = new Date("2027-01-04T15:00:00Z");
const TODAY = "2027-01-04";
const done: Turn = { text: "Here is what would change." };
const open = (id = exam): Turn => ({ tools: [["get_dashboard", { id }]] });
const rework = (input: object): Turn => ({ tools: [["rework_dashboard", { id: exam, ...input }]] });

async function say(turns: Turn[], viewer = alex) {
  const claude = fakeClaude(...turns);
  const id = crypto.randomUUID();
  const sent = await answerMessage({ db, claude, now: NOW }, viewer, { id, text: "Rework my exam plan" }, ZONE, () => {});
  if (!sent.ok) throw new Error(sent.reason);
  await sent.finished;
  const [exchange] = await listExchanges(db, viewer, id);
  expect(exchange.confirmation?.changes.every(isKnownChange) ?? true).toBe(true);
  return { id, exchange, card: exchange.confirmation!, asked: claude.asked };
}
const body = (request: Ask, i = 0) => results(request)[i].body;
const ok = { ok: true, status: "approved", refused: [] };
const taskNow = async (id: string, viewer = alex) => {
  const found = await getTask(db, viewer, id);
  return found.ok ? found.task : null;
};
const pageNow = async (id = exam) => {
  const found = await getDashboard(db, alex, id);
  if (!found.ok) throw new Error(found.reason);
  return found.dashboard;
};
const titlesIn = async (id: string) => {
  const found = await listContents(db, alex, id);
  return found.ok ? [...found.tasks, ...found.events, ...found.dashboards].map(({ title }) => title).sort() : [];
};
/** Everything in the household, to compare before and after. Versions differ after an undo. */
const all = async () => {
  const list = await listDashboards(db, alex);
  return {
    tasks: (await listTasks(db, alex)).map(({ title, dueDate, dashboardId, priority, tagIds }) => ({ title, dueDate, dashboardId, priority, tagIds })),
    dashboards: await Promise.all(list.map(async ({ id, title, goal, icon, parentId }) => ({ title, goal, icon, parentId, page: (await pageNow(id)).page }))),
  };
};
/** What the card says, as one text for each group. */
const words = async (held: HeldRework, viewer = alex) => {
  const members = [
    { id: alex.userId, name: "Alex Example", color: "blue" as const, isViewer: viewer === alex },
    { id: sam.userId, name: "Sam Example", color: "gold" as const, isViewer: viewer === sam },
  ];
  const { newTags, groups } = describeRework(held, { members, tags: await listTags(db, viewer), today: TODAY });
  return { newTags, groups: Object.fromEntries(groups.map(({ heading, lines }) => [heading, lines.map(({ title, details }) => [title, ...details].join(" | "))])) };
};

/** Something of every kind. Block names follow the order they are first shown in. */
const EVERYTHING = {
  changeDashboards: [
    {
      id: "exam",
      name: "Big exam",
      goal: "Pass in February",
      icon: "star",
      edits: [
        { action: "replace", block: "b2", text: [{ type: "text", markdown: "Study **four** days a week." }] },
        { action: "remove", block: "b3" },
        { action: "insert_after", block: "b2", text: [{ type: "tasks", from: "inside", tag: "revision" }] },
      ],
    },
    { id: "week", inside: "Practice" },
  ],
  addDashboards: [{ name: "Practice", icon: "flag", goal: "Old papers" }],
  addTasks: [{ title: "Read chapter 2", dueDate: "2027-01-08" }, { title: "Paper one", inside: "practice", tags: ["Revision"] }],
  addEvents: [{ title: "Mock exam", start: "2027-02-01T09:00", person: "me" }],
  changeTasks: [{ id: "read", dueDate: "2027-01-11", priority: "high" }],
  deleteTasks: ["quiz"],
};
const everything = () =>
  rework(JSON.parse(JSON.stringify(EVERYTHING).replace('"id":"exam"', `"id":"${exam}"`).replace('"id":"week"', `"id":"${week}"`).replace('"id":"read"', `"id":"${read}"`).replace('["quiz"]', `["${quiz}"]`)));

describe("looking at saved dashboards", () => {
  it("lists them, and opens one with its blocks and everything inside it", async () => {
    const tag = await createTag(db, alex, { name: "Revision", color: "green" });
    if (!tag.ok) throw new Error();
    await updateTask(db, alex, read, 1, { tagIds: [tag.tag.id] });
    const { asked } = await say([{ tools: [["list_dashboards", {}]] }, open(), done]);
    expect(body(asked[1])).toMatchObject({
      dashboards: [
        { id: exam, name: "Exam", goal: "Pass", inside: null, tasksDone: "0 of 2" },
        { id: week, name: "Week one", inside: { id: exam, name: "Exam" } },
      ],
    });
    expect(body(asked[2])).toMatchObject({
      id: exam,
      text: [
        { block: "b1", markdown: "## Plan" },
        { block: "b2", markdown: "Study daily." },
        { block: "b3", live: { type: "tasks", from: "here", byDay: true } },
      ],
      subDashboards: [{ id: week }],
      tasks: [
        { id: read, title: "Read chapter 1", tags: ["Revision"] },
        { id: quiz, title: "Quiz", inside: { id: week, name: "Week one" } },
      ],
      events: [],
    });
  });

  it("never shows the other person's private things, or says that there are any", async () => {
    const hidden = await dashboard("Surprise party", { visibility: "private" });
    await task("Secret cake", { visibility: "private", dashboardId: exam });
    const { asked } = await say([{ tools: [["list_dashboards", {}]] }, open(), open(hidden), done], sam);
    const shown = JSON.stringify(asked.at(-1)!.messages);
    expect(shown).not.toMatch(/Surprise|Secret/);
    expect(results(asked.at(-1)!).at(-1)!.body).toEqual({ error: "There is no such item." });
  });
});

describe("approving changes to a dashboard", () => {
  it("saves nothing before the button, then all of it, and Undo puts everything back", async () => {
    const before = await all();
    const { card, exchange, id, asked } = await say([open(), everything(), done]);
    expect(card).toMatchObject({ status: "pending", changes: [{ type: "dashboard", action: "rework", title: "Exam" }] });
    expect(exchange.changes).toEqual([]);
    expect(await all()).toEqual(before);
    expect(await listTags(db, alex)).toEqual([]);
    expect(body(asked[2]).dates).toEqual(["Friday 2027-01-08: Read chapter 2", "Monday 2027-01-11: Read chapter 1", "Monday 2027-02-01T09:00: Mock exam"]);

    expect(await decide(db, alex, card.id, true)).toEqual(ok);
    const page = await pageNow();
    const [tag] = await listTags(db, alex);
    expect(tag.name.toLowerCase()).toBe("revision");
    expect(page).toMatchObject({ title: "Big exam", goal: "Pass in February", icon: "star" });
    expect(page.page.map(({ type }) => type)).toEqual(["heading", "paragraph", "taskList"]);
    expect(page.page[2].props).toMatchObject({ from: "inside", tag: tag.id });
    expect(await titlesIn(exam)).toEqual(["Mock exam", "Practice", "Read chapter 1", "Read chapter 2"]);
    const practice = (await listDashboards(db, sam)).find(({ title }) => title === "Practice")!;
    expect(practice.visibility).toBe("shared");
    expect(await titlesIn(practice.id)).toEqual(["Paper one", "Week one"]);
    expect(await taskNow(read)).toMatchObject({ dueDate: "2027-01-11", priority: "high", title: "Read chapter 1" });
    expect(await taskNow(quiz)).toBeNull();

    const undone = await undoBatch(db, alex, id);
    expect(undone).toMatchObject({ ok: true, skipped: [] });
    expect(await all()).toEqual(before);
  });

  it("says no, and nothing happens", async () => {
    const before = await all();
    const { card } = await say([open(), everything(), done]);
    expect(await decide(db, alex, card.id, false)).toMatchObject({ status: "declined" });
    expect(await all()).toEqual(before);
  });

  it.each([
    ["a changed task was ticked off", () => setTaskCompleted(db, sam, read, true)],
    ["a task to delete was edited", () => updateTask(db, sam, quiz, 1, { title: "Quiz with Sam" })],
    ["its text changed", () => updateDashboard(db, sam, exam, 1, { goal: "Pass well" })],
  ])("saves nothing at all if %s since", async (_, change) => {
    const { card } = await say([open(), everything(), done]);
    expect((await change()).ok).toBe(true);
    const before = await all();
    const answer = await decide(db, alex, card.id, true);
    expect(answer).toMatchObject({ ok: true, refused: [{ index: 0, reason: "conflict" }] });
    expect(answer.ok && explainRefused(card.changes, answer.refused)).toMatch(/^Nothing was saved/);
    expect(await all()).toEqual(before);
    expect(await listTags(db, alex)).toEqual([]);
  });

  it("isn't stopped by a change to something it doesn't touch", async () => {
    const other = await task("Buy pens", { dashboardId: exam });
    const { card } = await say([open(), rework({ addTasks: [{ title: "Read chapter 2" }] }), done]);
    await updateTask(db, sam, other, 1, { title: "Buy blue pens" });
    expect(await decide(db, alex, card.id, true)).toEqual(ok);
    expect(await titlesIn(exam)).toEqual(["Buy blue pens", "Read chapter 1", "Read chapter 2", "Week one"]);
  });

  it("moves tasks in and out, and keeps the ones taken out", async () => {
    const loose = await task("Buy pens");
    const turns = [{ tools: [["list_tasks", {}]] } as Turn, open(), rework({ changeTasks: [{ id: loose, inside: week }, { id: read, inside: null }] }), done];
    const { card } = await say(turns);
    expect(await decide(db, alex, card.id, true)).toEqual(ok);
    expect([(await taskNow(loose))?.dashboardId, (await taskNow(read))?.dashboardId]).toEqual([week, null]);
    const { groups } = await words(card.changes[0] as HeldRework);
    expect(groups).toEqual({ "Changes 2 tasks": ["Buy pens | Moved to “Week one”", "Read chapter 1 | Taken out of its dashboard, and kept"] });
  });

  it("handles every date of a repeating event, but not its times", async () => {
    const club = await event("Study group", { repeats: { every: "week", until: null }, dashboardId: exam });
    const old = await event("Old group", { repeats: { every: "week", until: null }, dashboardId: exam });
    const { card, asked } = await say([
      open(),
      rework({ changeEvents: [{ id: club, start: "2027-01-21" }] }),
      rework({ changeEvents: [{ id: club, title: "Study club", inside: week }], deleteEvents: [old] }),
      done,
    ]);
    expect(body(asked[2]).error).toMatch(/repeats.*update_event/);
    expect((await words(card.changes[0] as HeldRework)).groups).toEqual({
      "Deletes 1 event": ["Old group | All dates, including past ones"],
      "Changes 1 event": ["Study group | All dates, including past ones | New title: “Study club” | Moved to “Week one”"],
    });
    expect(await decide(db, alex, card.id, true)).toEqual(ok);
    const now = await getEvent(db, alex, club);
    expect(now.ok && [now.event.title, now.event.dashboardId, now.event.repeats?.every]).toEqual(["Study club", week, "week"]);
    expect((await getEvent(db, alex, old)).ok).toBe(false);
  });

  it("keeps what goes in a private dashboard private", async () => {
    const gifts = await dashboard("Gifts", { visibility: "private" });
    const { card } = await say([open(gifts), { tools: [["rework_dashboard", { id: gifts, addTasks: [{ title: "Order the ring" }], addDashboards: [{ name: "Party", icon: "star" }] }]] }, done]);
    expect(await decide(db, alex, card.id, true)).toEqual(ok);
    expect(JSON.stringify([await listTasks(db, sam), await listDashboards(db, sam)])).not.toMatch(/ring|Party|Gifts/);
    expect((await words(card.changes[0] as HeldRework)).groups).toMatchObject({ "Adds 1 task": ["Order the ring | Private, so Sam can’t see it"] });
  });
});

describe("the card", () => {
  it("names everything it would do, with deletions first and on the button", async () => {
    const { card } = await say([open(), everything(), done]);
    const { newTags, groups } = await words(card.changes[0] as HeldRework);
    expect(newTags.map((name) => name.toLowerCase())).toEqual(["revision"]);
    expect(Object.keys(groups)[0]).toBe("Deletes 1 task");
    expect(groups).toEqual({
      "Deletes 1 task": ["Quiz"],
      "Changes to its page": [
        "Exam | New name: “Big exam” | New icon: star | Goal: “Pass in February” | Text taken away: “Study daily.\n[Tasks]” | In its place: “Study four days a week.” | New text: “[Tasks: with everything inside, tagged Revision]”",
        "Week one | Moved to “Practice”",
      ],
      "Changes 1 task": ["Read chapter 1 | Due Mon, Jan 11 | High priority"],
      "Adds 1 sub-dashboard": ["Practice | Shared | Old papers"],
      "Adds 2 tasks": ["Read chapter 2 | Due Fri, Jan 8 | Shared", "Paper one | Tags: Revision | In “Practice” | Shared"],
      "Adds 1 event": [expect.stringMatching(/^Mock exam \| .*Feb 1.* \| For you \| Shared$/)],
    });
    expect(approveLabel(card.changes)).toBe("Save and delete 1 task");
    expect(approveLabel([{ ...card.changes[0], plan: { ...(card.changes[0] as HeldRework).plan, deleted: [] } } as HeldRework])).toBe("Save changes");
  });

  it("still says so when a part without words goes, and names both people", async () => {
    const lined = await dashboard("Lined", { page: fromMarkdownText("One\n\n---\n\nTwo") });
    const wash = await task("Wash up", { dashboardId: lined });
    const input = { id: lined, changeDashboards: [{ id: lined, edits: [{ action: "remove", block: "b2" }] }], changeTasks: [{ id: wash, assignee: "both" }] };
    const { card } = await say([open(lined), { tools: [["rework_dashboard", input]] }, done]);
    expect((await words(card.changes[0] as HeldRework)).groups).toEqual({
      "Changes to its page": ["Lined | Changes its text, but no words"],
      "Changes 1 task": ["Wash up | For both of you"],
    });
    expect(await decide(db, alex, card.id, true)).toEqual(ok);
    expect((await pageNow(lined)).page).toHaveLength(2);
    expect((await taskNow(wash))?.assigneeId).toBe("both");
  });

  it("hides the title of something made private since", async () => {
    const own = await task("Sam's idea", { dashboardId: exam }, sam);
    const { id } = await say([open(), rework({ changeTasks: [{ id: own, priority: "high" }] }), done]);
    await updateTask(db, sam, own, 1, { visibility: "private" });
    const [{ confirmation }] = await listExchanges(db, alex, id);
    expect(JSON.stringify(confirmation)).not.toContain("idea");
    expect((await words(confirmation!.changes[0] as HeldRework)).groups).toEqual({ "Changes 1 task": ["A task that’s no longer available | High priority"] });
  });

  it("isn't offered by a page that doesn't know a part of it", async () => {
    const { card } = await say([open(), everything(), done]);
    const held = card.changes[0] as HeldRework;
    const [first] = held.plan.changed;
    const odd = (plan: object) => isKnownChange({ ...held, plan: { ...held.plan, ...plan } } as HeldRework);
    expect(odd({})).toBe(true);
    expect(odd({ archived: [] })).toBe(false);
    expect(odd({ changed: [{ ...first, changes: { visibility: "private" } }] })).toBe(false);
    expect(odd({ changed: [{ ...first, type: "note" }] })).toBe(false);
    expect(odd({ deleted: [{ type: "dashboard", id: week, version: 1 }] })).toBe(false);
  });
});

describe("checking what Claude asks for", () => {
  /** What Claude is told, after which nothing waits. */
  const refusal = async (input: object, first: Turn = open()) => {
    const { asked, exchange } = await say([first, rework(input), done]);
    expect(exchange.confirmation).toBeNull();
    return String(body(asked.at(-1)!).error);
  };

  it("only takes what it has looked at in this answer", async () => {
    const stranger = crypto.randomUUID();
    const hers = await task("Secret cake", { visibility: "private" }, sam);
    expect(await refusal({ addTasks: [{ title: "A" }] }, { tools: [["list_dashboards", {}]] })).toMatch(/Open the dashboard first/);
    for (const id of [stranger, hers]) {
      expect(await refusal({ deleteTasks: [id] })).toBe(`There is no task ${id} among the ones you have looked at.`);
      expect(await refusal({ changeTasks: [{ id, priority: "high" }] })).toMatch(/There is no task/);
    }
    expect(await refusal({ addTasks: [{ title: "A", inside: "Nowhere" }] })).toMatch(/neither a new dashboard/);
    expect(await refusal({ changeDashboards: [{ id: exam, edits: [{ action: "remove", block: "b9" }] }] })).toMatch(/no block b9/);
    expect(await refusal({ changeDashboards: [{ id: week, edits: [{ action: "remove", block: "b1" }] }] })).toMatch(/Open “Week one”/);
  });

  it("explains what doesn't work", async () => {
    expect(await refusal({})).toBe("Say what to change.");
    expect(await refusal({ changeTasks: [{ id: read }] })).toMatch(/Say what to change about/);
    expect(await refusal({ changeTasks: [{ id: read, dueDate: "2026-12-01" }] })).toMatch(/has passed/);
    expect(await refusal({ changeTasks: [{ id: read, priority: "high" }], deleteTasks: [read] })).toMatch(/twice/);
    expect(await refusal({ changeDashboards: [{ id: exam, inside: week }] })).toMatch(/can't go inside itself/);
    expect(await refusal({ addTasks: Array.from({ length: 61 }, (_, i) => ({ title: `Task ${i}` })) })).toMatch(/60 tasks and events/);
    const gifts = await dashboard("Gifts", { visibility: "private" });
    expect(await refusal({ changeTasks: [{ id: read, inside: gifts }] }, { tools: [["get_dashboard", { id: exam }], ["list_dashboards", {}]] })).toMatch(/private dashboard can't hold shared/);
  });

  it("refuses if it changed after Claude looked", async () => {
    const { asked } = await say([
      open(),
      async () => {
        await updateTask(db, sam, read, 1, { title: "Read it twice" });
        return rework({ changeTasks: [{ id: read, priority: "high" }] }) as { tools: [string, unknown][] };
      },
      done,
    ]);
    expect(body(asked[2]).error).toMatch(/“Read chapter 1”: It changed since you looked/);
  });

  it("keeps one set of changes per answer, and doesn't change those items on the side", async () => {
    const { asked, card } = await say([
      open(),
      rework({ changeTasks: [{ id: read, priority: "high" }] }),
      rework({ addTasks: [{ title: "Another" }] }),
      { tools: [["update_task", { id: read, title: "Changed" }]] },
      done,
    ]);
    expect(body(asked[3]).error).toMatch(/already has a draft/);
    expect(body(asked[4]).error).toMatch(/part of the changes to a dashboard/);
    expect((await taskNow(read))?.title).toBe("Read chapter 1");
    expect(card.changes).toHaveLength(1);
  });

  it("doesn't take an item that already waits for its own approval", async () => {
    const { asked, card } = await say([open(), { tools: [["delete_task", { id: read }]] }, rework({ changeTasks: [{ id: read, priority: "high" }] }), done]);
    expect(body(asked[3]).error).toMatch(/waiting for approval already/);
    expect(card.changes.map(({ action }) => action)).toEqual(["delete"]);
  });
});

describe("changing them while they wait", () => {
  it("shows them in the form Claude sends, and the new version replaces the old card", async () => {
    const first = await say([open(), everything(), done]);
    const look = await say([open(), { tools: [["get_dashboard_drafts", {}]] }, done]);
    const [{ id, changesTo, ...waiting }] = body(look.asked[2]).drafts as Record<string, unknown>[];
    expect([id, changesTo]).toEqual([first.card.id, exam]);
    expect(waiting).toMatchObject({ deleteTasks: [quiz], changeTasks: [{ id: read, dueDate: "2027-01-11" }], changeDashboards: [{ name: "Big exam" }, { id: week, inside: "Practice" }] });

    // Sent back unchanged, it would do exactly the same.
    const again = await say([open(), rework({ ...waiting, replaces: id }), done]);
    const plain = ({ card }: { card: typeof first.card }) => {
      const { plan } = card.changes[0] as HeldRework;
      return JSON.stringify(plan).replace(/"id":"(?!live1)[^"]{21,}"/g, '"id"');
    };
    expect(plain(again)).toBe(plain(first));
    expect((await listExchanges(db, alex, first.id))[0].confirmation!.status).toBe("replaced");
    expect(await decide(db, alex, first.card.id, true)).toEqual({ ok: false, reason: "decided" });
    expect(await decide(db, alex, again.card.id, true)).toEqual(ok);
  });
});

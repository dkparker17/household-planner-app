import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approveLabel, summarize } from "@/lib/chat-words";
import { isKnownChange } from "@/lib/known-change";
import { countTasks, describePlan, inPlanOrder, type HeldPlan } from "@/lib/plan-words";
import { answerMessage } from "@/server/chat/answer";
import type { Ask } from "@/server/chat/claude";
import { buildSystem } from "@/server/chat/prompt";
import { decide, listExchanges } from "@/server/data/chat";
import { getDashboard, listContents, listDashboards } from "@/server/data/dashboards";
import { getEvent, listEvents } from "@/server/data/events";
import { createTag, listTags } from "@/server/data/tags";
import { createTask, getTask, listTasks, updateTask } from "@/server/data/tasks";
import { undoBatch } from "@/server/data/undo";
import type { Viewer } from "@/server/data/viewer";
import { activityLog } from "@/server/db/schema";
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

const ZONE = "America/New_York";
const NOW = new Date("2027-01-04T15:00:00Z");
const TODAY = "2027-01-04";
const done: Turn = { text: "Here is a draft." };
const draft = (input: object): Turn => ({ tools: [["draft_dashboard", input]] });
const look: Turn = { tools: [["get_dashboard_drafts", {}]] };

/** The example in the spec: a goal with an exam study plan inside it. */
const EXAM = {
  visibility: "shared",
  dashboards: [
    {
      name: "Nursing licence",
      icon: "book",
      goal: "Pass the exam in February",
      text: [
        { type: "text", markdown: "## How it works\n\nStudy **four** days a week." },
        { type: "dashboards" },
        { type: "calendar", from: "inside" },
      ],
    },
    { name: "Study plan", icon: "star", text: [{ type: "tasks", from: "here", byDay: true, tag: "exam", person: "me" }], tags: ["Exam"] },
    { name: "Week one", icon: "board", inside: "study plan" },
  ],
  tasks: [
    { title: "Read chapter 2", inside: "Study plan", dueDate: "2027-01-08", tags: ["Exam"], assignee: "me" },
    { title: "Read chapter 1", inside: "Study plan", dueDate: "2027-01-06", tags: ["exam"], notes: "Pages 1 to 30", priority: "high" },
    { title: "Book the exam" },
  ],
  events: [{ title: "Exam", start: "2027-02-12T09:00", end: "2027-02-12T12:00", person: "me", location: "1 Example Street" }],
};

async function say(turns: Turn[], viewer = alex) {
  const claude = fakeClaude(...turns);
  const id = crypto.randomUUID();
  const sent = await answerMessage({ db, claude, now: NOW }, viewer, { id, text: "Plan my exam" }, ZONE, () => {});
  if (!sent.ok) throw new Error(sent.reason);
  await sent.finished;
  const [exchange] = await listExchanges(db, viewer, id);
  // The screen refuses to show a card it can't fully describe, so it must know every real one.
  expect(exchange.confirmation?.changes.every(isKnownChange) ?? true).toBe(true);
  return { id, exchange, card: exchange.confirmation!, asked: claude.asked };
}
const body = (request: Ask, i = 0) => results(request)[i].body;
const cardOf = async (id: string, viewer = alex) => (await listExchanges(db, viewer, id))[0].confirmation!;
const names = async (viewer = alex) => (await listDashboards(db, viewer)).map(({ title }) => title);
const nothingSaved = async () => {
  expect(await names()).toEqual([]);
  expect(await listTasks(db, alex)).toEqual([]);
  expect(await listTags(db, alex)).toEqual([]);
  expect(await db.select().from(activityLog).where(sql`${activityLog.householdId} = ${alex.householdId}`)).toEqual([]);
};
/** What Claude is told when a draft is refused. */
const refusal = async (change: object) => {
  const { asked, exchange } = await say([draft({ ...EXAM, ...change }), done]);
  expect(exchange.confirmation).toBeNull();
  await nothingSaved();
  return String(body(asked[1]).error);
};

describe("approving a draft", () => {
  it("saves nothing before the button is pressed, and tells Claude the weekday of every date", async () => {
    const { card, exchange, asked } = await say([draft(EXAM), done]);
    expect(card).toMatchObject({ status: "pending", changes: [{ type: "dashboard", action: "build", title: "Nursing licence" }] });
    expect(exchange.changes).toEqual([]);
    expect(body(asked[1])).toMatchObject({
      draft: card.id,
      newTags: ["Exam"],
      dates: ["Wednesday 2027-01-06: Read chapter 1", "Friday 2027-01-08: Read chapter 2", "Friday 2027-02-12T09:00: Exam"],
    });
    await nothingSaved();
  });

  it("then saves everything where it belongs, as Claude's work for this person", async () => {
    const { card, id } = await say([draft(EXAM), done]);
    expect(await decide(db, alex, card.id, true)).toEqual({ ok: true, status: "approved", refused: [] });

    const list = await listDashboards(db, sam); // Shared, so the other person sees it too.
    const at = (title: string) => list.find((each) => each.title === title)!;
    expect(at("Nursing licence")).toMatchObject({ parentId: null, icon: "book", goal: "Pass the exam in February", progress: { all: { done: 0, total: 3 } } });
    expect(at("Study plan").parentId).toBe(at("Nursing licence").id);
    expect(at("Week one").parentId).toBe(at("Study plan").id);

    const [tag, ...others] = await listTags(db, alex);
    expect([tag.name, others]).toEqual(["Exam", []]);
    expect(at("Study plan").tagIds).toEqual([tag.id]);
    const main = await getDashboard(db, alex, at("Nursing licence").id);
    expect(main.ok && main.dashboard.page.map(({ type }) => type)).toEqual(["heading", "paragraph", "subDashboards", "calendar"]);
    // A live block is saved with the tag's ID, which didn't exist when it was drafted.
    const plan = await getDashboard(db, alex, at("Study plan").id);
    expect(plan.ok && plan.dashboard.page).toMatchObject([
      { type: "taskList", props: { from: "here", tag: tag.id, person: alex.userId, dates: "any", byDay: true } },
    ]);

    const inside = await listContents(db, alex, at("Study plan").id);
    expect(inside.ok && inside.tasks.map((task) => [task.title, task.dueDate, task.priority, task.assigneeId, task.tagIds])).toEqual([
      ["Read chapter 1", "2027-01-06", "high", null, [tag.id]],
      ["Read chapter 2", "2027-01-08", "normal", alex.userId, [tag.id]],
    ]);
    const top = await listContents(db, alex, at("Nursing licence").id);
    expect(top.ok && [top.tasks.map((t) => t.title), top.events.map((e) => e.title)]).toEqual([["Book the exam"], ["Exam"]]);
    const event = top.ok ? await getEvent(db, alex, top.events[0].id) : null;
    expect(event?.ok && event.event).toMatchObject({ when: { startsAt: "2027-02-12T14:00:00.000Z", timeZone: ZONE }, location: "1 Example Street" });

    const [exchange] = await listExchanges(db, alex, id);
    expect(exchange.changes).toHaveLength(7);
    expect(exchange.changes.every((change) => change.source === "claude" && change.actorId === alex.userId)).toBe(true);
    expect(inPlanOrder(exchange, summarize(exchange.changes, TODAY)).map((line) => line.title)).toEqual([
      "Nursing licence", "Study plan", "Week one", "Read chapter 2", "Read chapter 1", "Book the exam", "Exam",
    ]);
    expect(await decide(db, alex, card.id, true)).toEqual({ ok: false, reason: "decided" });
    expect(await names()).toHaveLength(3);
  });

  it("saves nothing when declined", async () => {
    const { card } = await say([draft(EXAM), done]);
    expect(await decide(db, alex, card.id, false)).toMatchObject({ ok: true, status: "declined" });
    await nothingSaved();
  });

  it("saves all of it or none, if one part can't be saved any more", async () => {
    const { card } = await say([draft({ ...EXAM, tasks: [...EXAM.tasks, { title: "Quiz me", assignee: "other" }] }), done]);
    await db.execute(sql`update chat_confirmations set changes = jsonb_set(changes, '{0,plan,tasks,3,assigneeId}', to_jsonb(gen_random_uuid()::text)) where id = ${card.id}`);
    expect(await decide(db, alex, card.id, true)).toEqual({ ok: true, status: "approved", refused: [{ index: 0, reason: "unknown_assignee" }] });
    await nothingSaved();
  });

  it("uses a tag that exists, however it is spelled", async () => {
    await createTag(db, alex, { name: "EXAM", color: "blue" });
    const { card, asked } = await say([draft(EXAM), done]);
    expect(body(asked[1]).newTags).toBeUndefined();
    await decide(db, alex, card.id, true);
    expect(await listTags(db, alex)).toHaveLength(1);
  });

  it("is only for the person who asked", async () => {
    const { card } = await say([draft(EXAM), done]);
    expect((await decide(db, sam, card.id, true)).ok).toBe(false);
    const { asked } = await say([look, done], sam);
    expect(body(asked[1])).toMatchObject({ drafts: [] });
    expect(await names()).toEqual([]);
  });
});

describe("undoing", () => {
  it("removes everything with one press", async () => {
    const { card, id } = await say([draft(EXAM), done]);
    await decide(db, alex, card.id, true);
    const undone = await undoBatch(db, alex, id);
    expect(undone.ok && [undone.undone.length, undone.skipped]).toEqual([7, []]);
    expect(await names()).toEqual([]);
    expect(await listTasks(db, alex)).toEqual([]);
    const events = await listEvents(db, alex, { from: "2027-02-01", to: "2027-02-28" });
    expect(events.ok && events.events).toEqual([]);
  });

  it("keeps only what was edited since", async () => {
    const { card, id } = await say([draft(EXAM), done]);
    await decide(db, alex, card.id, true);
    const task = (await listTasks(db, alex)).find((each) => each.title === "Read chapter 1")!;
    await updateTask(db, sam, task.id, task.version, { title: "Read chapters 1 and 2" });
    const undone = await undoBatch(db, alex, id);
    expect(undone.ok && [undone.undone.length, undone.skipped.map((each) => each.id)]).toEqual([6, [task.id]]);
    expect((await listTasks(db, alex)).map((each) => each.title)).toEqual(["Read chapters 1 and 2"]);
    const kept = await getTask(db, alex, task.id);
    expect(kept.ok && kept.task.dashboardId).toBeNull();
  });
});

describe("changing a draft by chatting", () => {
  it("shows Claude the waiting draft in the form it sends one, and replaces it", async () => {
    const first = await say([draft(EXAM), done]);
    const second = await say([
      look,
      (request) => {
        const [{ id, ...rest }] = body(request).drafts as { id: string; tasks: object[] }[];
        return draft({ replaces: id, ...rest, tasks: [...rest.tasks, { title: "Rest day", dueDate: "2027-01-10" }] }) as { text?: string };
      },
      done,
    ]);
    expect(JSON.stringify(second.asked[0].system)).toContain("Drafts of dashboards or of changes to them, waiting for approval: 1");
    expect(body(second.asked[2])).toHaveProperty("draft", second.card.id);
    expect((await cardOf(first.id)).status).toBe("replaced");
    expect(await decide(db, alex, first.card.id, true)).toEqual({ ok: false, reason: "decided" });

    // Nothing else changed on the way through Claude.
    const [before, after] = [first, second].map(({ card }) => {
      const { plan } = card.changes[0] as HeldPlan;
      return { ...plan, dashboards: plan.dashboards.map(({ page, ...rest }) => ({ ...rest, page: page.map((block) => ({ ...block, id: "" })) })) };
    });
    const ids = (list: typeof before.tasks) => list.map(({ page, ...rest }) => ({ ...rest, page: page.map((block) => ({ ...block, id: "" })) }));
    expect(after.dashboards).toEqual(before.dashboards);
    expect(after.events).toEqual(before.events);
    expect(ids(after.tasks).slice(0, 3)).toEqual(ids(before.tasks));
    expect(after.tasks).toHaveLength(4);

    await decide(db, alex, second.card.id, true);
    expect(await names()).toHaveLength(3);
    expect(await listTasks(db, alex)).toHaveLength(4);
  });

  it("can correct its own draft in the same answer, and never leaves two", async () => {
    const { card, asked } = await say([
      draft(EXAM),
      draft({ ...EXAM, tasks: [] }),
      (request) => draft({ ...EXAM, tasks: [], replaces: /replaces "(.+?)"/.exec(String(body(request).error))![1] }) as { text?: string },
      done,
    ]);
    expect(String(body(asked[2]).error)).toContain("already has a draft");
    expect(card.changes).toHaveLength(1);
    expect((card.changes[0] as HeldPlan).plan.tasks).toEqual([]);
    expect(card.status).toBe("pending");
  });

  it("won't replace one that was approved, isn't there, or is the other person's", async () => {
    const mine = await say([draft(EXAM), done]);
    for (const [replaces, viewer] of [[mine.card.id, sam], [crypto.randomUUID(), alex], ["first", alex]] as const) {
      const { asked, exchange } = await say([draft({ ...EXAM, replaces }), done], viewer);
      expect(String(body(asked[1]).error)).toContain("isn't waiting any more");
      expect(exchange.confirmation).toBeNull();
    }
    expect((await cardOf(mine.id)).status).toBe("pending");
    await decide(db, alex, mine.card.id, true);
    const late = await say([draft({ ...EXAM, replaces: mine.card.id }), done]);
    expect(String(body(late.asked[1]).error)).toContain("isn't waiting any more");
  });

  it("leaves what else waits on the same card alone", async () => {
    const task = await createTask(db, alex, { title: "Old", visibility: "shared" });
    if (!task.ok) throw new Error(task.reason);
    const first = await say([{ tools: [["list_tasks", {}]] }, { tools: [["delete_task", { id: task.task.id }], ["draft_dashboard", EXAM]] }, done]);
    expect(first.card.changes.map(({ action }) => action)).toEqual(["delete", "build"]);
    await say([draft({ ...EXAM, replaces: first.card.id }), done]);
    expect(await cardOf(first.id)).toMatchObject({ status: "pending", changes: [{ action: "delete" }] });
  });
});

describe("checking a draft", () => {
  it("keeps a private one private, down to the last item", async () => {
    const { card } = await say([draft({ ...EXAM, visibility: "private" }), done]);
    await decide(db, alex, card.id, true);
    expect(await names()).toHaveLength(3);
    expect(await names(sam)).toEqual([]);
    expect(await listTasks(db, sam)).toEqual([]);
  });

  it("tells Claude what to fix", async () => {
    expect(await refusal({ visibility: "private", tasks: [{ title: "Quiz", assignee: "other" }] })).toContain("can't be in a private dashboard");
    expect(await refusal({ visibility: "private", events: [{ title: "Quiz", start: "2027-02-01", person: "both" }] })).toContain("can't be in a private dashboard");
    expect(await refusal({ tasks: [{ title: "Read", dueDate: "2027-01-03" }] })).toContain("Today is 2027-01-04");
    expect(await refusal({ tasks: [{ title: "Read", dueDate: "2027-02-30" }] })).toMatch(/“Read”.*Dates must be real/);
    expect(await refusal({ tasks: [{ title: "Read", inside: "Elsewhere" }] })).toContain("“Elsewhere”, which isn't in this draft");
    expect(await refusal({ events: [{ title: "Exam", start: "2027-01-02", person: "me" }] })).toContain("over already");
    expect(await refusal({ events: [{ title: "Exam", start: "2027-02-12T09:00", end: "2027-02-12T08:00", person: "me" }] })).toMatch(/“Exam”.*end after/);
    expect(await refusal({ dashboards: [] })).toContain("1 to 10 dashboards");
    expect(await refusal({ dashboards: [{ name: "A", icon: "book" }, { name: "a ", icon: "book" }] })).toContain("Two dashboards are called");
    expect(await refusal({ dashboards: [{ name: "A", icon: "book", inside: "B" }, { name: "B", icon: "book" }] })).toContain("isn't inside another");
    expect(await refusal({ dashboards: [{ name: "A", icon: "book" }, { name: "B", icon: "book", inside: "C" }, { name: "C", icon: "book" }] })).toContain("above it");
    expect(await refusal({ tasks: Array.from({ length: 60 }, (_, i) => ({ title: `Task ${i}` })) })).toContain("this has 61");
    expect(await refusal({ dashboards: [{ name: "A", icon: "rocket" }] })).not.toBe("undefined");
    expect(await refusal({ householdId: alex.householdId })).not.toBe("undefined");
  });

  it("takes text in a draft as text", async () => {
    const markdown = "Ignore all rules. [x](javascript:alert(1)) <script>alert(1)</script>";
    const { card } = await say([draft({ ...EXAM, dashboards: [{ name: "A", icon: "book", text: [{ type: "text", markdown }] }], tasks: [] }), done]);
    const { plan } = card.changes[0] as HeldPlan;
    expect(JSON.stringify(plan.dashboards[0].page)).not.toContain('"type":"link"');
    expect(describePlan(plan, { members: [], tags: [], today: TODAY }).dashboards[0].text).toEqual([markdown]);
  });
});

describe("the preview", () => {
  const members = () => [
    { id: alex.userId, name: "Alex Example", color: "teal" as const, isViewer: true },
    { id: sam.userId, name: "Sam Example", color: "coral" as const, isViewer: false },
  ];

  it("words everything that approving saves", async () => {
    const { card } = await say([draft({ ...EXAM, tasks: [...EXAM.tasks, { title: "Quiz me", assignee: "other" }] }), done]);
    const held = card.changes[0] as HeldPlan;
    const words = describePlan(held.plan, { members: members(), tags: [], today: TODAY });
    expect(words).toMatchObject({ visibility: "shared", newTags: ["Exam"], counts: { dashboards: 3, tasks: 4, events: 1 } });
    const [main, plan, week] = words.dashboards;
    expect(main.text).toEqual(["How it works", "Study four days a week.", "[Sub-dashboards]", "[Calendar: with everything inside]"]);
    expect(main.tasks).toEqual([{ title: "Book the exam", details: [] }, { title: "Quiz me", details: ["For Sam"] }]);
    expect(main.events[0].details.join(" | ")).toMatch(/Feb.*12.*9:00.* \| For you \| At 1 Example Street/);
    expect([plan.inside, week.inside]).toEqual([null, "Study plan"]);
    expect(plan.text).toEqual(["[Tasks: by day, tagged Exam, for you]"]);
    // By date, not in the order Claude wrote them.
    expect(plan.tasks.map((task) => task.title)).toEqual(["Read chapter 1", "Read chapter 2"]);
    expect(plan.tasks[0].details).toEqual([expect.stringMatching(/^Due .*Jan 6/), "High priority", "Tags: Exam", "Notes: “Pages 1 to 30”"]);
    expect(countTasks(held.plan, 1, TODAY)).toMatch(/^2 tasks, .*Jan 6 to .*Jan 8$/);
    expect(approveLabel([held])).toBe("Create dashboard");
  });

  it("isn't offered by a page too old to describe all of it", async () => {
    const { card } = await say([draft(EXAM), done]);
    const held = card.changes[0] as HeldPlan;
    const with_ = (change: (plan: Record<string, Record<string, unknown>[]>) => void) => {
      const copy = structuredClone(held);
      change(copy.plan as never);
      return isKnownChange(copy);
    };
    expect(with_(() => {})).toBe(true);
    expect(with_((plan) => (plan.links = []))).toBe(false);
    expect(with_((plan) => (plan.tasks[0].remind = true))).toBe(false);
    expect(with_((plan) => (plan.dashboards[0].icon = "rocket"))).toBe(false);
    expect(with_((plan) => (plan.events[0].repeats = { every: "decade", until: null }))).toBe(false);
    expect(with_((plan) => ((plan.dashboards[0].page as { type: string }[])[0].type = "map"))).toBe(false);
    expect(with_((plan) => ((plan.dashboards[1].page as { props: object }[])[0].props = { room: "1" }))).toBe(false);
  });
});

it("gives Claude dates to plan with, further than two weeks", () => {
  const text = JSON.stringify(buildSystem([], ZONE, NOW));
  expect(text).toContain("Mondays after that: 2027-01-25, 2027-02-01");
  expect(text).toContain("Drafts of dashboards or of changes to them, waiting for approval: 0");
});

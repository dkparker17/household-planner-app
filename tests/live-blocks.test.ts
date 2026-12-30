import { blockToNode, BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, docToBlocks } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { liveSpecs } from "@/components/live-specs";
import { cleanPage } from "@/lib/clean-page";
import { byDueDay, shownInText, tasksFor } from "@/lib/dashboards";
import { LIVE, settingsOf, type LiveType } from "@/lib/live-blocks";
import { formatOf, PAGE_FORMAT, plainText, type Block } from "@/lib/page";
import type { TaskSummary } from "@/server/data";
import { checkPage } from "@/server/page/check";
import { toMarkdownText } from "@/server/page/markdown";
import { editBlocks } from "@/server/page/stored";
import { page } from "./helpers/page";

const TAG = "0b6cf1de-7d0f-4c6e-9d55-5d4a3f1f5a10";
let count = 0;
const live = (type: LiveType, props: object = {}, children: Block[] = []) =>
  ({ id: `live${(count += 1)}`, type, props: { ...settingsOf(type, {}), ...props }, children }) as Block;
const TYPES = Object.keys(LIVE) as LiveType[];
const accepted = (block: unknown) => checkPage([block]).ok;

describe("live blocks in a page", () => {
  it.each(TYPES)("saves one, and the editor opens it unchanged: %s", (type) => {
    const saved = [live(type)];
    expect(checkPage(saved)).toMatchObject({ ok: true, page: { blocks: saved, blocksFormat: PAGE_FORMAT, blocksText: "" } });

    const { pmSchema } = BlockNoteEditor.create({ schema: BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, ...liveSpecs } }) });
    const nodes = saved.map((block) => blockToNode(block as never, pmSchema));
    const opened = docToBlocks(pmSchema.nodes.doc.create(null, pmSchema.nodes.blockGroup.create(null, nodes)));
    expect(cleanPage(opened as never)).toStrictEqual(saved);
  });

  it("accepts every setting it offers", () => {
    for (const type of TYPES) {
      for (const [name, setting] of Object.entries(LIVE[type])) {
        const values = "values" in setting ? setting.values : typeof setting.default === "boolean" ? [true, false] : ["", TAG];
        for (const value of values) expect(accepted(live(type, { [name]: value })), `${type} ${name} ${value}`).toBe(true);
      }
    }
  });

  it.each([
    ["an unknown choice", live("taskList", { from: "elsewhere" })],
    ["an ID in place of the dashboard", live("taskList", { from: TAG })],
    ["a setting that doesn't exist, such as an item", live("taskList", { task: TAG })],
    ["a setting of another block", live("calendar", { byDay: true })],
    ["the wrong kind of value", live("taskList", { byDay: "yes" })],
    ["something that isn't an ID", live("taskList", { tag: "<b>" })],
    ["a missing setting", { ...live("calendar"), props: {} }],
    ["words of its own", { ...live("linkedItems"), content: [{ type: "text", text: "Secret", styles: {} }] }],
    ["a block that doesn't exist", { ...live("linkedItems"), type: "constructor" }],
  ])("refuses %s", (_, block) => {
    expect(accepted(block)).toBe(false);
  });

  it("puts anything unknown in pasted blocks back to the default, so the page can still be saved", () => {
    const pasted = { ...live("taskList"), props: { from: "x", tag: "<b>", dates: "week", byDay: "yes", item: TAG } };
    const cleaned = cleanPage([pasted] as never);
    expect(cleaned[0].props).toEqual({ from: "here", tag: "", person: "", dates: "week", byDay: false });
    expect(checkPage(cleaned).ok).toBe(true);
  });

  it("needs the newer format only on pages that have one, however deep", () => {
    const [plain] = page("- a\n  - b");
    expect(formatOf([plain])).toBe(1);
    expect(formatOf([{ ...plain, children: [live("calendar")] }])).toBe(2);
  });

  it("leaves nothing in search or a file but what kind of block it is", () => {
    const blocks = [...page("Before"), live("taskList", { tag: TAG, person: TAG }), ...page("After", "u")];
    expect(plainText(blocks)).toBe("Before\nAfter");
    expect(plainText(blocks, { nameLive: true })).toBe("Before\n[Tasks]\nAfter");
    expect(toMarkdownText(blocks)).toBe("Before\n\n*Tasks, shown live in the planner*\n\nAfter\n");
  });

  it("stays as it is when Claude changes another block", () => {
    const [text] = page("Old");
    const block = live("calendar", { view: "week" });
    const next = editBlocks([text, block], [{ action: "replace", id: text.id, blocks: page("New", "n") }]);
    expect(next?.[1]).toBe(block);
  });
});

const task = (values: Partial<TaskSummary>) =>
  ({ id: "t", dueDate: null, completedAt: null, assigneeId: null, ownerId: "alex", visibility: "shared", tagIds: [], ...values }) as TaskSummary;
const TODAY = "2026-12-30";
const tasks = [
  task({ id: "late", dueDate: "2026-12-01" }),
  task({ id: "today", dueDate: TODAY, tagIds: [TAG] }),
  task({ id: "soon", dueDate: "2027-01-06", assigneeId: "sam" }),
  task({ id: "later", dueDate: "2027-01-29", assigneeId: "both" }),
  task({ id: "undated" }),
  task({ id: "was late", dueDate: "2026-12-01", completedAt: "2026-12-02T10:00:00Z" }),
  task({ id: "done", dueDate: "2026-12-31", completedAt: "2026-12-30T10:00:00Z" }),
];

describe("what a task list shows", () => {
  const shown = (settings: object) =>
    tasksFor(tasks, { from: "here", tag: "", person: "", dates: "any", byDay: false, ...settings }, TODAY).map(({ id }) => id);

  it("shows everything without filters", () => expect(shown({})).toHaveLength(tasks.length));
  it("keeps late tasks until they are done, whatever dates it is for", () => {
    expect(shown({ dates: "today" })).toEqual(["late", "today"]);
    expect(shown({ dates: "week" })).toEqual(["late", "today", "soon", "done"]);
    expect(shown({ dates: "month" })).toEqual(["late", "today", "soon", "later", "done"]);
  });
  it("filters by tag, and by person with the same rule as Today", () => {
    expect(shown({ tag: TAG })).toEqual(["today"]);
    expect(shown({ person: "sam", dates: "month" })).toEqual(["late", "today", "soon", "later", "done"]);
    expect(shown({ person: "alex", dates: "month" })).toEqual(["late", "today", "later", "done"]);
  });
  it("groups by day, with late ones first and undated ones last", () => {
    const groups = byDueDay(tasks.slice(0, 5), TODAY).map(({ day, tasks }) => [day, tasks.map(({ id }) => id)]);
    expect(groups).toEqual([["late", ["late"]], [TODAY, ["today"]], ["2027-01-06", ["soon"]], ["2027-01-29", ["later"]], ["none", ["undated"]]]);
  });
});

describe("what a dashboard's text already shows", () => {
  const nothing = { tasks: false, events: false, dashboards: false };

  it("counts only blocks that leave nothing out", () => {
    expect(shownInText(page("Just text"))).toEqual(nothing);
    expect(shownInText([live("taskList"), live("calendar", { from: "inside" }), live("subDashboards")])).toEqual({ tasks: true, events: true, dashboards: true });
    for (const filter of [{ tag: TAG }, { person: "sam" }, { from: "everywhere" }]) {
      expect(shownInText([live("taskList", filter), live("calendar", filter)])).toEqual(nothing);
    }
    expect(shownInText([live("taskList", { dates: "week" }), live("linkedItems")])).toEqual(nothing);
  });
  it("finds one indented under another block", () => {
    expect(shownInText([{ ...page("- a")[0], children: [live("taskList", { byDay: true })] }]).tasks).toBe(true);
  });
});

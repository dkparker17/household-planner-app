import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, localDate } from "@/lib/dates";
import { changedFields, unsavedEdits, type Draft, unlessChanged } from "@/lib/draft";
import { createIdleWatcher } from "@/lib/idle";
import { groupTasks, hasAnyTag, inView } from "@/lib/today";
import type { TaskSummary } from "@/server/data/tasks";
import { page } from "./helpers/page";

const task = (values: Partial<TaskSummary> = {}): TaskSummary => ({
  id: crypto.randomUUID(),
  ownerId: "me",
  assigneeId: null,
  repeats: null,
  visibility: "shared",
  title: "Task",
  dueDate: null,
  dueTime: null,
  priority: "normal",
  version: 1,
  completedAt: null,
  hasPage: false,
  tagIds: [],
  dashboardId: null,
  ...values,
});

const originalZone = process.env.TZ;
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

describe("the sections of Today", () => {
  it.each([
    ["2026-12-30", "overdue"],
    ["2026-12-31", "today"],
    ["2027-01-01", "upcoming"],
    ["2027-01-07", "upcoming"],
    ["2027-01-08", "later"],
    [null, "undated"],
  ] as const)("puts a task due %s under %s on 2026-12-31", (dueDate, section) => {
    const one = task({ dueDate });
    const sections = groupTasks([one], "2026-12-31");
    expect(sections[section]).toEqual([one]);
    expect(Object.values(sections).flat()).toHaveLength(1);
  });

  it("shows a finished task only under Done, and only on the day it was finished", () => {
    process.env.TZ = "America/New_York";
    const done = task({ dueDate: "2026-12-01", completedAt: "2027-01-01T04:30:00.000Z" }); // 11:30 pm, Dec 31
    expect(groupTasks([done], "2026-12-31")).toMatchObject({ done: [done], overdue: [] });
    expect(Object.values(groupTasks([done], "2027-01-01")).flat()).toEqual([]);
  });

  it.each([
    ["America/New_York", "2026-12-31"],
    ["UTC", "2027-01-01"],
    ["Pacific/Kiritimati", "2027-01-01"],
    ["Pacific/Pago_Pago", "2026-12-31"],
  ])("uses the device's date in %s", (zone, expected) => {
    process.env.TZ = zone;
    expect(localDate(new Date("2027-01-01T04:59:00Z"))).toBe(expected);
  });

  it("counts days correctly across clock changes and leap days", () => {
    process.env.TZ = "America/New_York";
    expect(addDays("2027-03-13", 2)).toBe("2027-03-15");
    expect(addDays("2027-11-06", 2)).toBe("2027-11-08");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });
});

describe("Mine and Everyone", () => {
  it.each([
    ["assigned to me", { ownerId: "them", assigneeId: "me" }, true],
    ["for both of us", { ownerId: "them", assigneeId: "both" }, true],
    ["shared and unassigned", { ownerId: "them" }, true],
    ["my own private task", { visibility: "private" }, true],
    ["assigned to the other person", { assigneeId: "them" }, false],
    ["someone else's private task", { ownerId: "them", visibility: "private" }, false],
  ] as const)("Mine: %s", (_, values, expected) => {
    expect(inView(task(values), "mine", "me")).toBe(expected);
  });

  it("Everyone adds the other person's shared tasks", () => {
    expect(inView(task({ assigneeId: "them" }), "everyone", "me")).toBe(true);
  });
});

describe("filtering by tag", () => {
  it("shows tasks with any chosen tag, and everything when none is chosen", () => {
    const tagged = task({ tagIds: ["health", "home"] });
    expect(hasAnyTag(tagged, [])).toBe(true);
    expect(hasAnyTag(tagged, ["home", "work"])).toBe(true);
    expect(hasAnyTag(tagged, ["work"])).toBe(false);
    expect(hasAnyTag(task(), ["work"])).toBe(false);
  });
});

describe("unsaved edits after a conflict", () => {
  const base: Draft = {
    title: "Milk",
    page: [],
    dueDate: null,
    dueTime: null,
    priority: "normal",
    assigneeId: null,
    visibility: "shared",
    tagIds: [],
    dashboardId: null,
    repeats: null,
  };

  it("sends only what the person changed", () => {
    expect(changedFields(base, { ...base, dueDate: "2027-01-02" })).toEqual({ dueDate: "2027-01-02" });
  });

  it("treats tags as a set, so choosing them in another order is not a change", () => {
    const tagged = { ...base, tagIds: ["a", "b"] };
    expect(changedFields(tagged, { ...tagged, tagIds: ["b", "a"] })).toEqual({});
    expect(changedFields(tagged, { ...tagged, tagIds: ["a"] })).toEqual({ tagIds: ["a"] });
    expect(changedFields(tagged, { ...tagged, tagIds: ["a", "c"] })).toEqual({ tagIds: ["a", "c"] });
  });

  it("keeps the person's text, and ignores fields only the other person changed", () => {
    const latest = { ...base, title: "Oat milk", priority: "high" } as const;
    expect(unsavedEdits(base, { ...base, title: "Milk x2", page: page("Two") }, latest)).toEqual({
      title: "Milk x2",
      page: page("Two"),
    });
  });

  it("doesn't count the database's order of a block's fields as a change", () => {
    const [block] = page("Milk");
    const reordered = Object.fromEntries(Object.entries(block).reverse()) as typeof block;
    expect(changedFields({ ...base, page: [block] }, { ...base, page: [reordered] })).toEqual({});
    const two = page("Milk\n\nEggs");
    expect(changedFields({ ...base, page: two }, { ...base, page: two.toReversed() })).toHaveProperty("page");
  });

  it("drops an edit both people made the same way", () => {
    expect(unsavedEdits(base, { ...base, title: "Oat milk" }, { ...base, title: "Oat milk" })).toEqual({});
  });

  it("keeps text through a second conflict, unless it was typed over", () => {
    const kept = { title: "Mine", page: page("Old text") };
    expect(unsavedEdits(base, { ...base, page: page("New text") }, { ...base, title: "Theirs" }, kept)).toEqual({
      title: "Mine",
      page: page("New text"),
    });
  });
});

describe("pausing when idle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("goes idle after the limit, and reports coming back at once", () => {
    const changes: boolean[] = [];
    const watcher = createIdleWatcher(5000, (idle) => changes.push(idle));
    vi.advanceTimersByTime(4000);
    watcher.active();
    vi.advanceTimersByTime(4999);
    expect(changes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(changes).toEqual([true]);
    watcher.active();
    expect(changes).toEqual([true, false]);
    vi.advanceTimersByTime(5000);
    expect(changes).toEqual([true, false, true]);
    watcher.stop();
  });

  it("notices time away even if the timer never ran, as when a laptop sleeps", () => {
    const changes: boolean[] = [];
    const watcher = createIdleWatcher(5000, (idle) => changes.push(idle));
    vi.setSystemTime(Date.now() + 60_000);
    watcher.active();
    expect(changes).toEqual([false]);
    watcher.stop();
  });
});

describe("emptying a form after a slow save", () => {
  it("leaves what was typed since", () => {
    expect(unlessChanged("Milk", "")("Milk")).toBe("");
    expect(unlessChanged("Milk", "")("Bread")).toBe("Bread");
  });
});

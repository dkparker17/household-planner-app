import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { Origin } from "../data/activity";
import { holdChanges, holdPlan, waitingPlans } from "../data/chat";
import { getEvent, listEvents, type EventSummary, type PlannerEvent } from "../data/events";
import { applyChange, type HeldChange, type Item, type ItemType } from "../data/held";
import { listLinks, setLinked, type ItemRef } from "../data/links";
import type { Member } from "../data/household";
import { getNote, listNotes, type Note, type NoteSummary } from "../data/notes";
import { applyPlan, planTags } from "../data/plans";
import { searchText } from "../data/search";
import { listTags, type Tag } from "../data/tags";
import { getTask, listTasks, type Task, type TaskSummary } from "../data/tasks";
import type { Viewer } from "../data/viewer";
import type { Database } from "../db/types";
import { itemKey } from "../../lib/calendar";
import { clockIn } from "../../lib/time-zone";
import { PAGE_FORMAT, type Block, type BlockEdit } from "../../lib/page";
import { fromMarkdownText, toMarkdownText } from "../page/markdown";
import { describePlan, planDays, toPlan } from "./draft";
import { firstName } from "./prompt";
import { parse, type Call } from "./schemas";
import { daysOf, describeWhen, resolveWhen } from "./times";

// Claude's tools call the same functions as the screens, as the signed-in person.

export const MAX_CHANGED = 5;
export const MAX_CALLS = 25;
const LISTED = 200;
/** Fewer, because each one shows the start of its text. */
const NOTES_LISTED = 50;

const PROBLEMS: Record<string, string> = {
  not_found: "There is no such item.",
  invalid:
    "Something in that wasn't valid. Titles are 1 to 200 characters, tag names 1 to 40, and an item can have 20 tags. Dates must be real.",
  owner_only: "Only the item's owner can change who sees it.",
  private_dashboard: "It is in a private dashboard, which can't hold shared items. The person has to take it out of there first.",
  must_be_shared: "An item for the other person, or for both, has to be shared.",
  unknown_assignee: "That person isn't in this household.",
  unknown_person: "That person isn't in this household.",
  page_too_long: "Notes can hold 100,000 characters and 2,000 blocks. That would be too long.",
  unknown_block: "One of those blocks is no longer there. Open the item again and use the blocks it shows.",
  unknown_tag: "One of those tags no longer exists.",
  ends_before_start: "It has to end after it starts, and a last date can't be before the first.",
  which_dates: "This event repeats now. Look it up again, then say which dates.",
  all_dates_only: "Who can see it, and how it repeats, are the same for every date. Ask the person whether to change all of them.",
  too_long_to_repeat: "Each one has to be over before the next begins.",
};

type Outcome = { content: unknown; isError?: boolean };
const problem = (error: string, latest?: unknown): Outcome => ({ content: { error, latest }, isError: true });

type AnyItem = Task | TaskSummary | PlannerEvent | EventSummary | Note | NoteSummary;
type Create = Extract<Call, { name: "create_task" | "create_event" | "create_note" }>;
type Which = Extract<HeldChange, { action: "delete" }>["dates"];
type Update = Extract<Call, { name: "update_task" | "update_event" | "update_note" }>;
type EditNotes = Extract<Call, { name: "edit_notes" }>;
type ChangeCall = Create | Update | EditNotes | Extract<Call, { name: "complete_task" | "delete_task" | "delete_event" | "delete_note" }>;

/** What Claude last saw of an item. An edit is refused if the item has changed since. */
type Seen = Pick<AnyItem, "version" | "visibility" | "tagIds"> & {
  type: ItemType;
  /** Undefined if it has notes that Claude hasn't read. */
  page?: Block[];
  /** Only events have these. */
  when?: PlannerEvent["when"];
  repeats?: PlannerEvent["repeats"];
};

/** Only for tools that open or change one type of item. */
const typeOf = (name: Call["name"]): ItemType => (name.endsWith("_event") ? "event" : name.endsWith("_note") ? "note" : "task");
const kindOf = (item: AnyItem): ItemType => ("when" in item ? "event" : "dueDate" in item ? "task" : "note");
const LOOK_UP: Record<ItemType, string> = {
  task: "Look the task up first, with list_tasks or get_task.",
  event: "Look the event up first, with list_events or get_event. For a repeating event, send its date too.",
  note: "Look the note up first, with search_notes or get_note.",
};
const matches = (title: string, wanted = "") => title.toLowerCase().includes(wanted.trim().toLowerCase());
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What the card needs, to say exactly which dates are affected. */
const aboutDates = (dates: Which, item?: Partial<Pick<Seen, "when" | "repeats">>) =>
  dates && item?.when && item.repeats ? { dates, about: { when: item.when, repeats: item.repeats } } : {};
/** A saved item stands for one date, or for all of them. */
const savedDates = (item: Item) =>
  "when" in item ? aboutDates(item.date ? { scope: "one", date: item.date } : { scope: "all" }, item) : {};

type Setting = { db: Database; viewer: Viewer; members: Member[]; messageId: string; timeZone: string; today: string };

/** Everything the server remembers while answering one message. Nothing here comes from Claude's say-so. */
export function createToolbox({ db, viewer, members, messageId, timeZone, today }: Setting) {
  const origin: Origin = { source: "claude", batchId: messageId };
  const other = members.find((m) => !m.isViewer);
  let tags: Tag[] = [];
  /** By ID, and by date too for a repeating event, because its dates can differ. */
  const seen = new Map<string, Seen>();
  /** Every existing or new item changed by this message, or asked to be. */
  const touched = new Set<string>();
  const waiting = new Set<string>();
  /** The type of every item shown to Claude, including ones only seen as a link. */
  const types = new Map<string, ItemRef["type"]>();
  /** New tags already on the card, so asking twice doesn't list them twice. */
  const offered = new Set<string>();
  /** Short names for the blocks shown to Claude. Each keeps its name all through this answer. */
  const blockNames = new Map<string, string>();
  const namedBlocks = new Map<string, { itemId: string; id: string }>();
  let holdEverything = false;
  let calls = 0;
  /** The card with the draft this message made, if it made one. */
  let drafted: string | null = null;

  const person = (userId: string | null) => {
    if (!userId) return "nobody";
    if (userId === "both") return "both";
    if (userId === viewer.userId) return "me";
    return other?.id === userId ? firstName(other.name) : "someone else";
  };
  function nameOf(itemId: string, { id }: Block): string {
    const key = `${itemId} ${id}`;
    const name = blockNames.get(key) ?? `b${blockNames.size + 1}`;
    blockNames.set(key, name);
    namedBlocks.set(name, { itemId, id });
    return name;
  }
  /** Each block as Markdown under its short name, and which block it is indented under. */
  const describePage = (itemId: string, page: Block[], under?: string): Record<string, string>[] =>
    page.flatMap((block) => {
      const name = nameOf(itemId, block);
      const markdown = toMarkdownText([{ ...block, children: [] }]).trimEnd();
      return [{ block: name, markdown, ...(under && { under }) }, ...describePage(itemId, block.children, name)];
    });
  const canRead = (item: Item) => item.pageFormat <= PAGE_FORMAT;
  const notesOf = (item: Item) => (canRead(item) ? describePage(item.id, item.page) : "They can't be shown right now.");

  function describe(item: AnyItem) {
    const shared = {
      id: item.id,
      title: item.title,
      visibility: item.visibility,
      owner: person(item.ownerId),
      tags: item.tagIds.flatMap((tagId) => tags.find((tag) => tag.id === tagId)?.name ?? []),
    };
    if ("when" in item) {
      return {
        ...shared,
        person: person(item.person),
        ...describeWhen(item.when, timeZone),
        ...(item.repeats && { repeats: item.repeats, ...(item.date ? { date: item.date } : { timesAreFor: "its first date" }) }),
        location: item.location,
        ...("page" in item ? { notes: notesOf(item) } : { hasNotes: item.hasPage }),
      };
    }
    if (!("dueDate" in item)) {
      const changed = clockIn(item.updatedAt, timeZone).slice(0, 10);
      return { ...shared, changed, ...("page" in item ? { text: notesOf(item) } : { begins: item.excerpt }) };
    }
    return {
      ...shared,
      assignee: person(item.assigneeId),
      dueDate: item.dueDate,
      priority: item.priority,
      done: item.completedAt !== null,
      ...("page" in item ? { notes: notesOf(item) } : { hasNotes: item.hasPage }),
    };
  }
  function remember(item: AnyItem, page: Block[] | undefined) {
    const { version, visibility, tagIds } = item;
    const own = { type: kindOf(item), ...("when" in item && { when: item.when, repeats: item.repeats }) };
    types.set(item.id, own.type);
    seen.set(itemKey(item), { version, visibility, tagIds, page, ...own });
  }
  /** Remembers a whole item that is about to be shown to Claude. */
  function show(item: Item) {
    remember(item, canRead(item) ? item.page : undefined);
    return describe(item);
  }

  /** Remembers and describes the first ones, without their notes. */
  function showList(found: (TaskSummary | EventSummary | NoteSummary)[], most = LISTED) {
    const listed = found.slice(0, most);
    for (const item of listed) {
      const before = seen.get(itemKey(item));
      // Notes already read at this same version still count as read.
      const hasText = "hasPage" in item ? item.hasPage : item.excerpt !== "";
      remember(item, hasText ? (before?.version === item.version ? before.page : undefined) : []);
    }
    return {
      items: listed.map(describe),
      rest: {
        ...(found.length > most && { notListed: found.length - most }),
        tags: tags.map((tag) => tag.name),
      },
    };
  }

  async function listTasksFor(titleContains?: string): Promise<Outcome> {
    const [all, currentTags] = await Promise.all([listTasks(db, viewer), listTags(db, viewer)]);
    tags = currentTags;
    const { items, rest } = showList(all.filter((task) => matches(task.title, titleContains)));
    return { content: { tasks: items, ...rest } };
  }

  async function listEventsFor(from: string, to: string, titleContains?: string): Promise<Outcome> {
    const [all, currentTags] = await Promise.all([listEvents(db, viewer, { from, to }), listTags(db, viewer)]);
    if (!all.ok) return problem("Give from and to as YYYY-MM-DD, in order, at most 100 days apart.");
    tags = currentTags;
    const found = all.events.filter((event) => {
      const { first, last } = daysOf(event.when, timeZone); // The list has a day to spare on each side.
      return first <= to && last >= from && matches(event.title, titleContains);
    });
    const { items, rest } = showList(found);
    return { content: { events: items, ...rest } };
  }

  /** Notes can be changed straight from here, except their text. Tasks and events have to be opened first. */
  async function searchNotes(words = ""): Promise<Outcome> {
    const [all, currentTags] = await Promise.all([listNotes(db, viewer), listTags(db, viewer)]);
    tags = currentTags;
    if (!words.trim()) {
      const { items, rest } = showList(all, NOTES_LISTED);
      return { content: { notes: items, ...rest } };
    }
    const result = await searchText(db, viewer, words);
    if (!result.ok) return problem("Search for one to ten words, at most 200 characters.");
    const found = result.found.map(({ type, id, title, part, updatedAt }) => {
      const note = type === "note" && all.find((one) => one.id === id);
      if (note) {
        const { begins: _, ...about } = showList([note]).items[0] as { begins?: string };
        return { type, ...about, part };
      }
      types.set(id, type);
      return { type, id, title, changed: clockIn(updatedAt, timeZone).slice(0, 10), part };
    });
    return { content: { found, ...(result.more && { more: "There are more. Add a word to narrow it down." }) } };
  }

  /** Turns "me", "other" and "both" into what is saved, so Claude never handles a person's ID. */
  function toPerson(who: "me" | "other" | "both"): string | null {
    if (who === "me") return viewer.userId;
    if (!other) return null;
    return who === "other" ? other.id : "both";
  }

  /** Splits tag names into ones to use now and ones that need a button press first. */
  async function resolveTags({ input }: Create | Update, current: string[]) {
    if (!input.tags && !input.newTags) return {};
    tags = await listTags(db, viewer);
    const find = (name: string) => tags.find((tag) => sameName(tag.name, name));
    const missing = (input.tags ?? []).filter((name) => !find(name));
    if (missing.length > 0) {
      return `No such tag: ${missing.join(", ")}. Existing tags: ${tags.map((t) => t.name).join(", ") || "none"}. If the person asked for a tag that isn't there, send it in newTags instead.`;
    }
    const asked = input.newTags ?? [];
    const known = [...(input.tags ?? []), ...asked].flatMap((name) => find(name)?.id ?? []);
    const newTags = asked.filter((name, i) => !find(name) && asked.findIndex((n) => sameName(n, name)) === i);
    return {
      // Without a full set, tags from newTags that turned out to exist are added to the current ones.
      ...((input.tags || known.length > 0) && { tagIds: input.tags ? known : [...current, ...known] }),
      ...(newTags.length > 0 && { newTags: newTags.map((name) => name.trim()) }),
    };
  }

  /** What Claude saw of the item it wants to change. For a repeating event, of the date it named. */
  const lookedUp = (input: ChangeCall["input"]) => {
    if (!("id" in input)) return undefined;
    const date = "date" in input ? input.date : undefined;
    const single = seen.get(input.id);
    return seen.get(itemKey({ id: input.id, date })) ?? (single?.repeats ? undefined : single);
  };

  /** Nothing for an event that happens once. Words for Claude if it has to say more. */
  function datesFor(input: ChangeCall["input"], item?: Seen): Which | string {
    if (!item?.repeats) return undefined;
    const { date, which } = input as { date?: string; which?: "one" | "all" };
    if (!which) return "This event repeats. Say which: one or all. If the person didn't make it clear, ask them.";
    if (which === "all") return { scope: "all", date };
    return date ? { scope: "one", date } : "Say which date, exactly as list_events gave it.";
  }

  /** Claude's edits, with each block's real ID and the new text as blocks. */
  function toEdits({ id: itemId, edits }: EditNotes["input"]): BlockEdit[] | string {
    const planned: BlockEdit[] = [];
    for (const { action, block, markdown } of edits) {
      const named = block === null ? null : namedBlocks.get(block);
      if (named === undefined || (named && named.itemId !== itemId)) return `This item has no block ${block}. Use the blocks it shows.`;
      if (!named && action !== "insert_after") return "Say which block.";
      const blocks = action === "remove" ? [] : fromMarkdownText(markdown ?? "");
      if (action !== "remove" && blocks.length === 0) return "Give the new text in markdown. To take a block away, use remove.";
      planned.push({ action, id: named?.id ?? null, blocks });
    }
    return planned;
  }

  /** Works out the exact change, using only items Claude has looked at in this answer. */
  async function prepare(call: ChangeCall): Promise<HeldChange | string> {
    const item = lookedUp(call.input);
    if (call.name === "edit_notes" && !item) return "Open it first, with get_note, get_task or get_event. For a repeating event, send its date too.";
    const type = call.name === "edit_notes" ? item!.type : typeOf(call.name);
    const dates = datesFor(call.input, item);
    if ("id" in call.input) {
      if (item?.type !== type) return LOOK_UP[type];
      if (typeof dates === "string") return dates;
      const { id } = call.input;
      if (call.name === "delete_task" || call.name === "delete_event" || call.name === "delete_note") {
        return { type, action: "delete", id, ...aboutDates(dates, item) };
      }
      if (call.name === "complete_task") return { type, action: "complete", id, completed: call.input.completed };
      if (call.name === "edit_notes") {
        if (!item.page) return `Open it with get_${type} first, so you can see its text.`;
        const edits = toEdits(call.input);
        if (typeof edits === "string") return edits;
        return { type, action: "update", id, version: item.version, changes: { edits }, ...aboutDates(dates, item) };
      }
    }

    const edit = call as Create | Update;
    const { title, visibility } = edit.input;
    const values: Record<string, unknown> = { title, visibility };
    if ("notes" in edit.input && edit.input.notes !== undefined) values.page = fromMarkdownText(edit.input.notes);
    if (edit.name === "create_note") values.page = fromMarkdownText(edit.input.text ?? "");
    const who = "person" in edit.input ? edit.input.person : "assignee" in edit.input ? edit.input.assignee : undefined;
    if (who) {
      const id = who === "nobody" ? null : toPerson(who);
      if (!id && who !== "nobody") return "Nobody else has joined this household yet.";
      values[type === "event" ? "person" : "assigneeId"] = id;
    }
    if (edit.name === "create_task" || edit.name === "update_task") {
      values.dueDate = edit.input.dueDate;
      values.priority = edit.input.priority;
    } else if (edit.name === "create_event" || edit.name === "update_event") {
      const { start, end, timeZone: elsewhere, location, repeats } = edit.input;
      values.location = location;
      values.repeats = repeats;
      if (start !== undefined || end !== undefined || elsewhere !== undefined) {
        const when = resolveWhen({ start, end, timeZone: elsewhere }, timeZone, item?.when);
        if (typeof when === "string") return when;
        values.when = when;
      }
    }
    const wanted = await resolveTags(edit, item?.tagIds ?? []);
    if (typeof wanted === "string") return wanted;
    const { newTags, ...known } = wanted;
    const changes = Object.fromEntries(Object.entries({ ...values, ...known }).filter(([, value]) => value !== undefined));
    if (!("id" in edit.input)) return { type, action: "create", input: changes, ...(newTags && { newTags }) };
    const { id } = edit.input;
    const on = aboutDates(dates as Which, item);
    if (Object.keys(changes).length > 0) {
      return { type, action: "update", id, version: item!.version, changes, ...(newTags && { newTags }), ...on };
    }
    return newTags ? { type, action: "tag", id, newTags, ...on } : "Say what to change.";
  }

  const makesShared = (change: HeldChange, item?: Seen) =>
    change.action === "update" &&
    change.changes.visibility === "shared" &&
    item?.visibility === "private";

  /** A change to one date gives the event a new version. The others Claude saw are still as they were. */
  function keepUp(change: HeldChange, version: number) {
    if (change.action !== "update" || !change.dates) return;
    for (const [key, item] of seen) {
      if (key !== change.id && !key.startsWith(`${change.id} `)) continue;
      if (change.dates.scope === "all") seen.delete(key); // Its times and the rest may differ now.
      else if (item.version === change.version) seen.set(key, { ...item, version });
    }
  }

  /** Puts new tags on the card for an item that is already saved. */
  async function offer(type: ItemType, id: string, names: string[], on: ReturnType<typeof aboutDates>) {
    const keys = names.map((name) => `${id} ${JSON.stringify(on.dates)} ${name.toLowerCase()}`);
    const newTags = names.filter((_, i) => !offered.has(keys[i]));
    if (newTags.length > 0) await holdChanges(db, viewer, messageId, [{ type, action: "tag", id, newTags, ...on }]);
    keys.forEach((key) => offered.add(key));
    const which = names.length > 1 ? `The tags ${names.join(", ")} don't` : `The tag ${names[0]} doesn't`;
    return `${which} exist yet. The person has to press a button to create and add ${names.length > 1 ? "them" : "it"}.`;
  }

  async function change(call: ChangeCall): Promise<Outcome> {
    let planned = await prepare(call);
    if (typeof planned === "string") return problem(planned);
    const id = "id" in planned ? planned.id : null;
    // Later changes to an item with something waiting have to wait too, or the approval would clash with them.
    let hold =
      holdEverything ||
      planned.action === "delete" ||
      makesShared(planned, lookedUp(call.input)) ||
      (id !== null && waiting.has(id));
    const newTags = "newTags" in planned ? planned.newTags : undefined;

    // New tags always wait, so check them together with the rest before any of it is saved.
    const checked = hold || newTags ? await applyChange(db, viewer, planned, origin, { rehearse: true }) : null;
    let result = checked;
    if (!hold && planned.action !== "tag" && checked?.ok !== false) {
      const { newTags: _, ...now } = planned as Extract<HeldChange, { action: "create" | "update" }>;
      result = await applyChange(db, viewer, now, origin);
    }
    if (planned.action === "update" && planned.dates?.scope === "all" && !result!.ok && result!.reason === "resets_dates") {
      // Nothing was saved. The card says how many, and the button is the person's yes.
      planned = { ...planned, dates: { ...planned.dates, reset: true }, resets: result!.count };
      hold = true;
      result = await applyChange(db, viewer, planned, origin, { rehearse: true });
    }
    if (!result!.ok) {
      const { reason, latest } = result!;
      if (reason === "conflict" && latest) {
        return problem("It changed since you looked. Here is the latest version. Decide again.", show(latest));
      }
      return problem(PROBLEMS[reason]);
    }
    if (hold) {
      await holdChanges(db, viewer, messageId, [planned]);
      if (id) waiting.add(id);
      return { content: { waiting: "Nothing has changed yet. The person has to press a button to approve this." } };
    }
    if (planned.action === "tag") return { content: { waiting: await offer(planned.type, planned.id, planned.newTags, aboutDates(planned.dates, planned.about)) } };
    const { item, before } = result!;
    keepUp(planned, item.version);
    return {
      content: {
        [before === item.version ? "alreadyThatWay" : "saved"]: show(item),
        ...(newTags && { waiting: await offer(planned.type, item.id, newTags, savedDates(item)) }),
      },
    };
  }

  async function linksOf(type: ItemType, id: string) {
    const found = await listLinks(db, viewer, { type, id });
    if (!found.ok) return [];
    found.links.forEach((link) => types.set(link.id, link.type));
    return found.links.map((link) => ({ id: link.id, type: link.type, title: link.title }));
  }

  async function link({ id, otherId, linked }: Extract<Call, { name: "link_items" }>["input"]): Promise<Outcome> {
    const [type, otherType] = [types.get(id), types.get(otherId)];
    if (!type || !otherType) return problem("Look both items up first, and use their IDs exactly.");
    // Refused rather than held. A link is quick to ask for again, and grants nothing.
    if (touched.size > MAX_CHANGED) {
      return problem(
        `One message can't change more than ${MAX_CHANGED} items, so this wasn't done and isn't waiting. Say so, and offer to do it in their next message.`,
      );
    }
    const result = await setLinked(db, viewer, { type, id }, { type: otherType, id: otherId }, linked, origin);
    if (!result.ok) return problem(result.reason === "invalid" ? "An item can't be linked to itself." : PROBLEMS.not_found);
    return { content: { [result.changed ? "saved" : "alreadyThatWay"]: linked ? "linked" : "not linked" } };
  }

  /** Always waits for the button, however small. That press covers everything in the draft. */
  async function draft({ replaces, ...input }: Extract<Call, { name: "draft_dashboard" }>["input"]): Promise<Outcome> {
    if (drafted && replaces !== drafted) {
      return problem(`This answer already has a draft. To change it, send the whole new version with replaces "${drafted}".`);
    }
    tags = await listTags(db, viewer);
    const plan = toPlan(input, { timeZone, today, tags, toPerson });
    if (typeof plan === "string") return problem(plan);
    const checked = await applyPlan(db, viewer, plan, origin, { rehearse: true });
    if (!checked.ok) return problem(`“${checked.title}”: ${PROBLEMS[checked.reason]}`);
    const held = await holdPlan(db, viewer, messageId, plan, replaces);
    if (!held.ok) {
      return problem("That draft isn't waiting any more. The person may have approved it already. Tell them, and ask what they would like.");
    }
    drafted = held.id;
    const newTags = planTags(plan).filter((name) => !tags.some((tag) => sameName(tag.name, name)));
    return {
      content: {
        waiting: "Nothing is saved yet. The person sees a preview and has to press a button to approve it.",
        draft: held.id,
        dates: planDays(plan),
        ...(newTags.length > 0 && { newTags }),
      },
    };
  }

  async function run(call: Call | string): Promise<Outcome> {
    if (typeof call === "string") return problem(call);
    switch (call.name) {
      case "list_tasks":
        return listTasksFor(call.input.titleContains);
      case "list_events":
        return listEventsFor(call.input.from, call.input.to, call.input.titleContains);
      case "search_notes":
        return searchNotes(call.input.words);
      case "get_task":
      case "get_note":
      case "get_event": {
        if (tags.length === 0) tags = await listTags(db, viewer);
        const found = await (call.name === "get_task"
          ? getTask(db, viewer, call.input.id)
          : call.name === "get_note"
            ? getNote(db, viewer, call.input.id)
            : getEvent(db, viewer, call.input.id, call.input.date));
        // A malformed ID gets the same answer as an unknown one.
        if (!found.ok) return problem(PROBLEMS.not_found);
        const item = "task" in found ? found.task : "note" in found ? found.note : found.event;
        return { content: { ...show(item), links: await linksOf(typeOf(call.name), item.id) } };
      }
      case "link_items":
        return link(call.input);
      case "draft_dashboard":
        return draft(call.input);
      case "get_dashboard_drafts": {
        const waitingNow = await waitingPlans(db, viewer);
        if (waitingNow.length === 0) return { content: { drafts: [], note: "None is waiting. It may have been approved, declined or left for over a day." } };
        return { content: { drafts: waitingNow.map(({ id, plan }) => ({ id, ...describePlan(plan, person) })) } };
      }
      default:
        return change(call);
    }
  }

  return {
    /** True once no more tools may be used for this message. */
    usedUp: () => calls >= MAX_CALLS,
    /** Runs every call from one step, in order, and answers all of them. */
    async runAll(blocks: Anthropic.ToolUseBlock[]): Promise<Anthropic.ToolResultBlockParam[]> {
      const allowed = blocks.slice(0, Math.max(0, MAX_CALLS - calls)).map(parse);
      calls += blocks.length;

      // Counted before anything runs, so a big step is held whole instead of stopping partway.
      for (const [i, call] of allowed.entries()) {
        if (typeof call === "string") continue;
        if (call.name.startsWith("create_")) touched.add(blocks[i].id);
        if (["update_task", "update_event", "update_note", "complete_task", "edit_notes"].includes(call.name) && "id" in call.input) {
          // Several single dates of one event count one by one.
          const date = "which" in call.input && call.input.which === "one" ? call.input.date : undefined;
          touched.add(itemKey({ id: call.input.id, date }));
        }
        if (call.name === "link_items") touched.add(call.input.id).add(call.input.otherId);
      }
      if (touched.size > MAX_CHANGED) holdEverything = true;

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const [i, block] of blocks.entries()) {
        const { content, isError } =
          i < allowed.length ? await run(allowed[i]) : problem("Too many steps for one message. Finish up now.");
        const { saved } = content as { saved?: { id?: string } };
        // From here on, a new item counts under its own ID, so linking it doesn't count it twice.
        if (saved?.id && touched.delete(block.id)) touched.add(saved.id);
        results.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: JSON.stringify(content),
          ...(isError && { is_error: true }),
        });
      }
      return results;
    },
  };
}

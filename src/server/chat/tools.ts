import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Origin } from "../data/activity";
import { holdChanges } from "../data/chat";
import type { Member } from "../data/household";
import { listTags, type Tag } from "../data/tags";
import {
  createTask,
  deleteTask,
  getTask,
  listTasks,
  setTaskCompleted,
  updateTask,
  type NewTask,
  type Result,
  type Task,
  type TaskChanges,
  type TaskSummary,
  type ToggleResult,
} from "../data/tasks";
import type { Viewer } from "../data/viewer";
import type { HeldChange } from "../db/schema";
import type { Database } from "../db/types";
import { firstName } from "./prompt";

// Claude's tools call the same functions as the screens, as the signed-in person.
// No tool takes a user or household ID. Lengths and dates are checked by those functions.

export const MAX_CHANGED = 5;
export const MAX_CALLS = 25;
const LISTED = 200;

const id = z.string().describe("The task's ID, from list_tasks.");
const assignee = z
  .enum(["me", "other", "both", "nobody"])
  .describe('"me" is the signed-in person. "both" is for the two of them together. "nobody" is unassigned.');
const visibility = z.enum(["shared", "private"]).describe("Private means only its owner can see it.");
const tagNames = z.array(z.string()).describe("Names of existing tags. This is the full set, not additions.");
const details = {
  notes: z.string().describe("The task's page, in Markdown. Replaces the whole page."),
  dueDate: z.string().nullable().describe("YYYY-MM-DD, or null for no date."),
  priority: z.enum(["normal", "high"]),
  assignee,
  tags: tagNames,
};

const TOOLS = {
  list_tasks: {
    description:
      "Lists open tasks and ones finished in the last two days, with the household's tags. Shows whether a task has notes, but not the notes.",
    input: z.strictObject({
      titleContains: z.string().describe("Only tasks whose title contains this text.").optional(),
    }),
  },
  get_task: {
    description: "Opens one task with its notes. Needed before changing notes that already exist.",
    input: z.strictObject({ id }),
  },
  create_task: {
    description: "Adds a task owned by the signed-in person.",
    input: z.strictObject({ title: z.string(), visibility, ...z.object(details).partial().shape }),
  },
  update_task: {
    description: "Changes a task. Leave out anything that should stay as it is.",
    input: z.strictObject({
      id,
      title: z.string().optional(),
      visibility: visibility.optional(),
      ...z.object(details).partial().shape,
    }),
  },
  complete_task: {
    description: "Marks a task as done, or not done.",
    input: z.strictObject({ id, completed: z.boolean() }),
  },
  delete_task: {
    description: "Asks to delete a task. The person always has to approve it first.",
    input: z.strictObject({ id }),
  },
};
type ToolName = keyof typeof TOOLS;
type Call = { [N in ToolName]: { name: N; input: z.infer<(typeof TOOLS)[N]["input"]> } }[ToolName];

/** Generated from the schemas above, so what Claude is told and what we check can't differ. */
export const toolDefinitions: Anthropic.Tool[] = Object.entries(TOOLS).map(([name, tool]) => {
  const { $schema: _, ...schema } = z.toJSONSchema(tool.input);
  return { name, description: tool.description, strict: true, input_schema: schema as Anthropic.Tool.InputSchema };
});

function parse(block: Anthropic.ToolUseBlock): Call | null {
  if (!Object.hasOwn(TOOLS, block.name)) return null;
  const parsed = TOOLS[block.name as ToolName].input.safeParse(wellFormed(block.input));
  return parsed.success ? ({ name: block.name, input: parsed.data } as Call) : null;
}

/** Half an emoji is valid in JavaScript but refused by the database's JSON columns. */
const wellFormed = (input: unknown): unknown =>
  JSON.parse(JSON.stringify(input ?? null), (_, value) =>
    typeof value === "string" ? value.toWellFormed() : value,
  );

const PROBLEMS: Record<string, string> = {
  not_found: "No such task.",
  invalid: "Something in that wasn't valid. Titles are 1 to 200 characters and dates are YYYY-MM-DD.",
  owner_only: "Only the task's owner can change who sees it.",
  must_be_shared: "A task for the other person, or for both, has to be shared.",
  unknown_assignee: "That person isn't in this household.",
  unknown_tag: "One of those tags no longer exists.",
};

type Outcome = { content: unknown; isError?: boolean };
const problem = (error: string, latest?: unknown): Outcome => ({ content: { error, latest }, isError: true });

type Setting = { db: Database; viewer: Viewer; members: Member[]; messageId: string };

/** Everything the server remembers while answering one message. Nothing here comes from Claude's say-so. */
export function createToolbox({ db, viewer, members, messageId }: Setting) {
  const origin: Origin = { source: "claude", batchId: messageId };
  const other = members.find((m) => !m.isViewer);
  let tags: Tag[] = [];
  /** The version of each task as Claude last saw it. An edit is refused if it has changed since. */
  const seen = new Map<string, { version: number; visibility: Task["visibility"]; notesUnread: boolean }>();
  /** Every existing or new task changed by this message, or asked to be. */
  const touched = new Set<string>();
  const waiting = new Set<string>();
  let holdEverything = false;
  let calls = 0;

  const person = (userId: string | null) => {
    if (!userId) return "nobody";
    if (userId === "both") return "both";
    if (userId === viewer.userId) return "me";
    return other?.id === userId ? firstName(other.name) : "someone else";
  };
  const describe = (task: Task | TaskSummary) => ({
    id: task.id,
    title: task.title,
    visibility: task.visibility,
    owner: person(task.ownerId),
    assignee: person(task.assigneeId),
    dueDate: task.dueDate,
    priority: task.priority,
    done: task.completedAt !== null,
    tags: task.tagIds.flatMap((tagId) => tags.find((tag) => tag.id === tagId)?.name ?? []),
    ...("notes" in task ? { notes: task.notes } : { hasNotes: task.hasNotes }),
  });
  /** Remembers a whole task that is about to be shown to Claude. */
  function show(task: Task) {
    seen.set(task.id, { version: task.version, visibility: task.visibility, notesUnread: false });
    return describe(task);
  }

  async function list(titleContains = ""): Promise<Outcome> {
    const [all, currentTags] = await Promise.all([listTasks(db, viewer), listTags(db, viewer)]);
    tags = currentTags;
    const wanted = titleContains.trim().toLowerCase();
    const found = all.filter((task) => task.title.toLowerCase().includes(wanted));
    const listed = found.slice(0, LISTED);
    for (const task of listed) {
      const before = seen.get(task.id);
      // Notes already read at this same version still count as read.
      const notesUnread = task.hasNotes && !(before?.version === task.version && !before.notesUnread);
      seen.set(task.id, { version: task.version, visibility: task.visibility, notesUnread });
    }
    return {
      content: {
        tasks: listed.map(describe),
        ...(found.length > LISTED && { notListed: found.length - LISTED }),
        tags: tags.map((tag) => tag.name),
      },
    };
  }

  /** Turns "other" and tag names into IDs, so Claude never handles a person's ID. */
  async function resolve(input: { assignee?: z.infer<typeof assignee>; tags?: string[] }) {
    const ids: { assigneeId?: string | null; tagIds?: string[] } = {};
    if ((input.assignee === "other" || input.assignee === "both") && !other) return "Nobody else has joined this household yet.";
    if (input.assignee) {
      ids.assigneeId = { me: viewer.userId, other: other?.id ?? null, both: "both", nobody: null }[input.assignee];
    }
    if (input.tags) {
      tags = await listTags(db, viewer);
      const found = input.tags.map((name) =>
        tags.find((tag) => tag.name.toLowerCase() === name.trim().toLowerCase()),
      );
      const missing = input.tags.filter((_, i) => !found[i]);
      if (missing.length > 0) {
        return `No such tag: ${missing.join(", ")}. Existing tags: ${tags.map((t) => t.name).join(", ") || "none"}. You can't create tags.`;
      }
      ids.tagIds = found.map((tag) => tag!.id);
    }
    return ids;
  }

  /** Works out the exact change, using only tasks Claude has looked at in this answer. */
  async function prepare(call: Call): Promise<HeldChange | string> {
    if (call.name === "create_task") {
      const { assignee: _, tags: __, ...fields } = call.input;
      const ids = await resolve(call.input);
      return typeof ids === "string" ? ids : { action: "create", input: { ...fields, ...ids } };
    }
    if (call.name === "list_tasks" || call.name === "get_task") return "Not a change.";
    const task = seen.get(call.input.id);
    if (!task) return "Look the task up first, with list_tasks or get_task.";
    const taskId = call.input.id;
    if (call.name === "delete_task") return { action: "delete", taskId };
    if (call.name === "complete_task") return { action: "complete", taskId, completed: call.input.completed };
    const { id: _, assignee: __, tags: ___, ...fields } = call.input;
    if (fields.notes !== undefined && task.notesUnread) {
      return "This task already has notes. Open it with get_task first, so nothing is lost.";
    }
    const ids = await resolve(call.input);
    if (typeof ids === "string") return ids;
    const changes = { ...fields, ...ids };
    if (Object.keys(changes).length === 0) return "Say what to change.";
    return { action: "update", taskId, version: task.version, changes };
  }

  const make = (on: Database, change: HeldChange): Promise<Result | ToggleResult> => {
    switch (change.action) {
      case "create":
        return createTask(on, viewer, change.input as NewTask, origin);
      case "update":
        return updateTask(on, viewer, change.taskId, change.version, change.changes as TaskChanges, origin);
      case "complete":
        return setTaskCompleted(on, viewer, change.taskId, change.completed, origin);
      case "delete":
        return deleteTask(on, viewer, change.taskId, origin);
    }
  };

  /** Makes the change and takes it back, to learn whether it would be allowed. */
  async function rehearse(change: HeldChange): Promise<Result> {
    let result: Result | undefined;
    const undo = new Error("rehearsal");
    try {
      await db.transaction(async (tx) => {
        result = await make(tx, change);
        throw undo;
      });
    } catch (error) {
      if (error !== undo) throw error;
    }
    return result!;
  }

  const makesShared = (change: HeldChange) =>
    change.action === "update" &&
    change.changes.visibility === "shared" &&
    seen.get(change.taskId)?.visibility === "private";

  async function change(call: Call): Promise<Outcome> {
    const planned = await prepare(call);
    if (typeof planned === "string") return problem(planned);
    const taskId = "taskId" in planned ? planned.taskId : null;
    // Later changes to a task with something waiting have to wait too, or the approval would clash with them.
    const hold =
      holdEverything ||
      planned.action === "delete" ||
      makesShared(planned) ||
      (taskId !== null && waiting.has(taskId));

    const result = hold ? await rehearse(planned) : await make(db, planned);
    if (!result.ok) {
      if (result.reason === "conflict") {
        return problem("It changed since you looked. Here is the latest version. Decide again.", show(result.latest));
      }
      return problem(PROBLEMS[result.reason]);
    }
    if (hold) {
      await holdChanges(db, viewer, messageId, [planned]);
      if (taskId) waiting.add(taskId);
      return { content: { waiting: "Nothing has changed yet. The person has to press a button to approve this." } };
    }
    return { content: { ["changed" in result && !result.changed ? "alreadyThatWay" : "saved"]: show(result.task) } };
  }

  async function run(call: Call | null): Promise<Outcome> {
    if (!call) return problem("That tool or its input wasn't valid.");
    if (call.name === "list_tasks") return list(call.input.titleContains);
    if (call.name === "get_task") {
      if (tags.length === 0) tags = await listTags(db, viewer);
      const result = await getTask(db, viewer, call.input.id);
      // A malformed ID gets the same answer as an unknown one.
      return result.ok ? { content: show(result.task) } : problem(PROBLEMS.not_found);
    }
    return change(call);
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
        if (call?.name === "create_task") touched.add(blocks[i].id);
        if (call?.name === "update_task" || call?.name === "complete_task") touched.add(call.input.id);
      }
      if (touched.size > MAX_CHANGED) holdEverything = true;

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const [i, block] of blocks.entries()) {
        const { content, isError } =
          i < allowed.length ? await run(allowed[i]) : problem("Too many steps for one message. Finish up now.");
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

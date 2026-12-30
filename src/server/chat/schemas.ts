import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { REPEATS } from "../../lib/repeats";

// What Claude can ask for. No tool takes a user or household ID. Lengths, dates and
// permissions are checked again by the functions the tools call.

const visibility = z.enum(["shared", "private"]).describe("Private means only its owner can see it.");
const titleContains = z.string().describe("Only items whose title contains this text.").optional();
const tags = z.array(z.string()).describe("Names of existing tags. This is the full set, not additions.");
const newTags = z
  .array(z.string())
  .describe(
    "Names of tags that don't exist yet, only if the person asked for them. Each waits for the person to press a button, then is created and added to this item.",
  );
const notes = z.string().describe("Notes for the new item, in Markdown.");
const noteId = z.string().describe("The note's ID, from search_notes.");

const taskId = z.string().describe("The task's ID, from list_tasks.");
const taskDetails = z
  .object({
    dueDate: z.string().nullable().describe("YYYY-MM-DD, or null for no date."),
    priority: z.enum(["normal", "high"]),
    assignee: z
      .enum(["me", "other", "both", "nobody"])
      .describe('"me" is the signed-in person. "both" is for the two of them together. "nobody" is unassigned.'),
    tags,
    newTags,
  })
  .partial().shape;

const eventId = z.string().describe("The event's ID, from list_events.");
const person = z
  .enum(["me", "other", "both"])
  .describe('Who it is for. "me" is the signed-in person. "both" is for the two of them.');
const date = z
  .string()
  .describe("Which one of a repeating event: its date exactly as list_events gave it, even if that one was moved to another day.");
const which = z
  .enum(["one", "all"])
  .describe(
    'Required for a repeating event, together with date. "one" is only that date. "all" is every date, including past ones. If the person didn\'t make it clear, ask them first.',
  );
const repeats = z.strictObject({
  every: z.enum(REPEATS),
  until: z.string().nullable().describe("The last day it may fall on, YYYY-MM-DD, or null if it has no end."),
});
const start = z.string().describe("YYYY-MM-DDTHH:MM, 24-hour. Or only YYYY-MM-DD for an all-day event.");
const eventDetails = z
  .object({
    end: z
      .string()
      .describe("In the same form as start. For an all-day event, its last day. If left out, a new event is one hour or one day, and a moved event keeps its length."),
    timeZone: z
      .string()
      .describe("Only if the person gives the time in another place, such as Asia/Tokyo. Otherwise times are in the person's own time zone."),
    location: z.string(),
    tags,
    newTags,
  })
  .partial().shape;

const edits = z
  .array(
    z.strictObject({
      action: z
        .enum(["replace", "insert_after", "remove"])
        .describe('"replace" changes that block and keeps what is under it. "remove" also removes what is under it.'),
      block: z.string().nullable().describe('The block, such as "b3", exactly as shown. Null only to insert at the start.'),
      markdown: z
        .string()
        .nullable()
        .describe('The new text, with its list mark or #, such as "- [ ] Milk". Several blocks at once are fine. Null to remove.'),
    }),
  )
  .min(1)
  // Checked here, not in the schema, because the API doesn't take a limit there.
  .refine((edits) => edits.length <= 50);

const TOOLS = {
  list_tasks: {
    description:
      "Lists open tasks and ones finished in the last two days, with the household's tags. Shows whether a task has notes, but not the notes.",
    input: z.strictObject({ titleContains }),
  },
  get_task: {
    description: "Opens one task with its notes and links. Needed before changing its notes.",
    input: z.strictObject({ id: taskId }),
  },
  create_task: {
    description: "Adds a task owned by the signed-in person.",
    input: z.strictObject({ title: z.string(), visibility, notes: notes.optional(), ...taskDetails }),
  },
  update_task: {
    description: "Changes a task, except its notes. Leave out anything that should stay as it is.",
    input: z.strictObject({
      id: taskId,
      title: z.string().optional(),
      visibility: visibility.optional(),
      ...taskDetails,
    }),
  },
  complete_task: {
    description: "Marks a task as done, or not done.",
    input: z.strictObject({ id: taskId, completed: z.boolean() }),
  },
  delete_task: {
    description: "Asks to delete a task. The person always has to approve it first.",
    input: z.strictObject({ id: taskId }),
  },
  list_events: {
    description:
      "Lists calendar events on these days, at most 100 days at once, with the household's tags. Tasks are not included. A repeating event is listed once for each date, with the same ID. Shows whether an event has notes, but not the notes.",
    input: z.strictObject({
      from: z.string().describe("First day, YYYY-MM-DD."),
      to: z.string().describe("Last day, YYYY-MM-DD."),
      titleContains,
    }),
  },
  get_event: {
    description:
      "Opens one event with its notes and links. Needed before changing its notes. For a repeating event, give the date.",
    input: z.strictObject({ id: eventId, date: date.optional() }),
  },
  create_event: {
    description: "Adds a calendar event owned by the signed-in person.",
    input: z.strictObject({ title: z.string(), start, person, visibility, repeats: repeats.optional(), notes: notes.optional(), ...eventDetails }),
  },
  update_event: {
    description:
      "Changes an event, except its notes. Leave out anything that should stay as it is. For every date of a repeating event, give the new start and end for the date you send, and the others move by as much.",
    input: z.strictObject({
      id: eventId,
      date: date.optional(),
      which: which.optional(),
      repeats: repeats.nullable().optional().describe("How it repeats, or null to stop it repeating. Only for all dates."),
      title: z.string().optional(),
      start: start.optional(),
      person: person.optional(),
      visibility: visibility.optional(),
      ...eventDetails,
    }),
  },
  edit_notes: {
    description:
      "Changes parts of a note's text, or of a task's or event's notes, and leaves the rest exactly as it is. Open the item first with get_note, get_task or get_event, which show its blocks.",
    input: z.strictObject({
      id: z.string().describe("The note's, task's or event's ID."),
      date: date.optional(),
      which: which.optional(),
      edits,
    }),
  },
  link_items: {
    description:
      "Links two items, or unlinks them. Works for tasks, events and notes in any combination. The link shows on both. Neither item changes otherwise.",
    input: z.strictObject({
      id: z.string().describe("One item's ID."),
      otherId: z.string().describe("The other item's ID."),
      linked: z.boolean().describe("True to link them, false to unlink them."),
    }),
  },
  delete_event: {
    description: "Asks to delete an event, or one date of it. The person always has to approve it first.",
    input: z.strictObject({ id: eventId, date: date.optional(), which: which.optional() }),
  },
  search_notes: {
    description:
      "Finds what is written down: notes, and also tasks and events, finished and past ones too, by words in their title or notes. Every word has to be there, but part of a word is enough. Shows only a part of the text. Without words, lists the last changed notes.",
    input: z.strictObject({ words: z.string().describe("One to three words that would be in the text, such as \"wifi\". Not a question.").optional() }),
  },
  get_note: {
    description: "Opens one note with its whole text and links. Needed before changing its text.",
    input: z.strictObject({ id: noteId }),
  },
  create_note: {
    description: "Adds a note owned by the signed-in person.",
    input: z.strictObject({
      title: z.string(),
      visibility,
      text: z.string().describe("The note's text, in Markdown. Don't repeat the title.").optional(),
      tags: tags.optional(),
      newTags: newTags.optional(),
    }),
  },
  update_note: {
    description: "Changes a note's title, tags or who can see it. For its text, use edit_notes. Leave out anything that should stay as it is.",
    input: z.strictObject({
      id: noteId,
      title: z.string().optional(),
      visibility: visibility.optional(),
      tags: tags.optional(),
      newTags: newTags.optional(),
    }),
  },
  delete_note: {
    description: "Asks to delete a note. The person always has to approve it first.",
    input: z.strictObject({ id: noteId }),
  },
};
type ToolName = keyof typeof TOOLS;
export type Call = { [N in ToolName]: { name: N; input: z.infer<(typeof TOOLS)[N]["input"]> } }[ToolName];

/**
 * In strict mode the API holds Claude to the exact format, but it refuses every message if the
 * formats are too complex together. These have the most optional fields or came last, so they go without.
 * Nothing depends on strict mode: `parse` checks every call.
 */
const LOOSE: string[] = ["get_event", "create_event", "update_event", "delete_event", "edit_notes", "search_notes", "get_note", "create_note", "update_note", "delete_note"] satisfies ToolName[];

/** Generated from the schemas above, so what Claude is told and what we check can't differ. */
export const toolDefinitions: Anthropic.Tool[] = Object.entries(TOOLS).map(([name, tool]) => {
  const { $schema: _, ...schema } = z.toJSONSchema(tool.input);
  return {
    name,
    description: tool.description,
    strict: !LOOSE.includes(name),
    input_schema: schema as Anthropic.Tool.InputSchema,
  };
});

/** Returns the checked call, or what is wrong with it in words Claude can act on. */
export function parse(block: Anthropic.ToolUseBlock): Call | string {
  if (!Object.hasOwn(TOOLS, block.name)) return "There is no such tool.";
  const parsed = TOOLS[block.name as ToolName].input.safeParse(wellFormed(block.input));
  if (parsed.success) return { name: block.name, input: parsed.data } as Call;
  const wrong = parsed.error.issues.map(({ path, message }) => [path.join("."), message].filter(Boolean).join(": "));
  return `That input wasn't valid. ${wrong.join("; ")}`.slice(0, 500);
}

/** Half an emoji is valid in JavaScript but refused by the database's JSON columns. */
const wellFormed = (input: unknown): unknown =>
  JSON.parse(JSON.stringify(input ?? null), (_, value) =>
    typeof value === "string" ? value.toWellFormed() : value,
  );

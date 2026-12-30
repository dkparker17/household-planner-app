import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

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
const notes = z.string().describe("The item's page, in Markdown. Replaces the whole page.");

const taskId = z.string().describe("The task's ID, from list_tasks.");
const taskDetails = z
  .object({
    notes,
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
    notes,
    tags,
    newTags,
  })
  .partial().shape;

const TOOLS = {
  list_tasks: {
    description:
      "Lists open tasks and ones finished in the last two days, with the household's tags. Shows whether a task has notes, but not the notes.",
    input: z.strictObject({ titleContains }),
  },
  get_task: {
    description: "Opens one task with its notes and links. Needed before changing notes that already exist.",
    input: z.strictObject({ id: taskId }),
  },
  create_task: {
    description: "Adds a task owned by the signed-in person.",
    input: z.strictObject({ title: z.string(), visibility, ...taskDetails }),
  },
  update_task: {
    description: "Changes a task. Leave out anything that should stay as it is.",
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
      "Lists calendar events on these days, at most 100 days at once, with the household's tags. Tasks are not included. Shows whether an event has notes, but not the notes.",
    input: z.strictObject({
      from: z.string().describe("First day, YYYY-MM-DD."),
      to: z.string().describe("Last day, YYYY-MM-DD."),
      titleContains,
    }),
  },
  get_event: {
    description: "Opens one event with its notes and links. Needed before changing notes that already exist.",
    input: z.strictObject({ id: eventId }),
  },
  create_event: {
    description: "Adds a calendar event owned by the signed-in person.",
    input: z.strictObject({ title: z.string(), start, person, visibility, ...eventDetails }),
  },
  update_event: {
    description: "Changes an event. Leave out anything that should stay as it is.",
    input: z.strictObject({
      id: eventId,
      title: z.string().optional(),
      start: start.optional(),
      person: person.optional(),
      visibility: visibility.optional(),
      ...eventDetails,
    }),
  },
  link_items: {
    description:
      "Links two items, or unlinks them. Works for tasks and events in any combination. The link shows on both. Neither item changes otherwise.",
    input: z.strictObject({
      id: z.string().describe("One item's ID."),
      otherId: z.string().describe("The other item's ID."),
      linked: z.boolean().describe("True to link them, false to unlink them."),
    }),
  },
  delete_event: {
    description: "Asks to delete an event. The person always has to approve it first.",
    input: z.strictObject({ id: eventId }),
  },
};
type ToolName = keyof typeof TOOLS;
export type Call = { [N in ToolName]: { name: N; input: z.infer<(typeof TOOLS)[N]["input"]> } }[ToolName];

/**
 * In strict mode the API holds Claude to the exact format, but it refuses every message if the
 * formats are too complex together. These two have the most optional fields, so they go without.
 * Nothing depends on strict mode: `parse` checks every call.
 */
const LOOSE: string[] = ["create_event", "update_event"] satisfies ToolName[];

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

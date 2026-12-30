import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { DASHBOARD_ICONS } from "../../lib/dashboard-icons";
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

const taskRepeats = z.strictObject({
  every: z.enum(REPEATS),
  interval: z.number().describe("1 for every one, 2 for every other one, 3 for every third. At most 99."),
  until: z.string().nullable().describe("The last day it may be due, YYYY-MM-DD, or null if it has no end."),
});
const dueTime = "HH:MM, 24-hour, only if the person gave a time to have it done by. It needs a dueDate.";
const taskId = z.string().describe("The task's ID, from list_tasks.");
const taskDetails = z
  .object({
    dueDate: z.string().nullable().describe("YYYY-MM-DD, or null for no date, which also takes its time away."),
    dueTime: z.string().nullable().describe(`${dueTime} Null for no time.`),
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

const dashboardId = z.string().describe("The dashboard's ID, from list_dashboards.");
const inside = z.string().describe("The name of the dashboard in this draft that it goes in. Left out, it goes in the first one.").optional();
const planTags = z.array(z.string()).describe("Names of tags, only if the person asked for them. Approving creates the ones that don't exist.").optional();
const plannedNotes = notes.optional();
const from = z
  .enum(["here", "inside", "everywhere"])
  .describe('"here" is what is in this dashboard. "inside" also has everything in the dashboards inside it. "everywhere" is the whole planner.');
const onlyTag = z.string().describe("Only items with this tag.").optional();
const onlyPerson = z.enum(["me", "other"]).describe("Only items for this person.").optional();
const pagePart = z.union([
  z.strictObject({ type: z.literal("text"), markdown: z.string() }),
  z
    .strictObject({
      type: z.literal("tasks"),
      from,
      dates: z.enum(["any", "today", "week", "month"]).optional(),
      byDay: z.boolean().describe("Group the tasks by day.").optional(),
      tag: onlyTag,
      person: onlyPerson,
    })
    .describe("A live list of tasks."),
  z
    .strictObject({ type: z.literal("calendar"), from, view: z.enum(["month", "week"]).optional(), tag: onlyTag, person: onlyPerson })
    .describe("A live calendar with events and due tasks."),
  z.strictObject({ type: z.literal("dashboards") }).describe("A live card with progress for each dashboard inside this one."),
]);

const insideAny = z
  .string()
  .describe("Where it goes: the name of a new dashboard in this call, or the ID of a saved one. Left out, it goes in this dashboard.")
  .optional();
const moveTo = z
  .string()
  .nullable()
  .describe("Only to move it: the name of a new dashboard in this call, or the ID of a saved one. Null takes it out and keeps it.")
  .optional();
const allTags = z.array(z.string()).describe("Only if the person asked. The names of all its tags, not additions.").optional();

const newDashboard = (inside: typeof insideAny) =>
  z.strictObject({
    name: z.string(),
    icon: z.enum(DASHBOARD_ICONS),
    goal: z.string().describe("What it is for, in one short sentence.").optional(),
    inside,
    text: z.array(pagePart).describe("What its page shows, from top to bottom.").optional(),
    tags: planTags,
  });
const newTask = (inside: typeof insideAny) =>
  z.strictObject({
    title: z.string(),
    inside,
    dueDate: z.string().describe("YYYY-MM-DD.").optional(),
    dueTime: z.string().describe(dueTime).optional(),
    priority: z.enum(["normal", "high"]).optional(),
    assignee: z.enum(["me", "other", "both"]).describe("Only if the person said who does it.").optional(),
    repeats: taskRepeats.describe("Only for something done again and again. It needs a dueDate.").optional(),
    notes: plannedNotes,
    tags: planTags,
  });
const newEvent = (inside: typeof insideAny) =>
  z.strictObject({
    title: z.string(),
    inside,
    start,
    end: eventDetails.end,
    timeZone: eventDetails.timeZone,
    person,
    location: z.string().optional(),
    repeats: repeats.optional(),
    notes: plannedNotes,
    tags: planTags,
  });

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
    input: z.strictObject({ title: z.string(), visibility, repeats: taskRepeats.describe("How it repeats. It needs a dueDate.").optional(), notes: notes.optional(), ...taskDetails }),
  },
  update_task: {
    description: "Changes a task, except its notes. Leave out anything that should stay as it is.",
    input: z.strictObject({
      id: taskId,
      title: z.string().optional(),
      visibility: visibility.optional(),
      repeats: taskRepeats.nullable().optional().describe("How it repeats, or null to stop it repeating."),
      ...taskDetails,
    }),
  },
  complete_task: {
    description: "Marks a task as done, or not done. Finishing one that repeats adds the next one.",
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
      "Links two items, or unlinks them. Works for tasks, events, notes and dashboards in any combination. The link shows on both. Neither item changes otherwise.",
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
  draft_dashboard: {
    description:
      "Drafts a new dashboard with everything in it: dashboards inside it, text, tasks and events. The person sees a preview and has to approve it, and nothing is saved before that. Send the whole draft in one call.",
    input: z.strictObject({
      replaces: z
        .string()
        .describe("To change a draft that is waiting: its ID, from get_dashboard_drafts. Send the whole new version, also what stays the same.")
        .optional(),
      visibility: visibility.describe("For everything in the draft. Private means only the signed-in person can see it."),
      dashboards: z.array(newDashboard(inside)).describe("The main dashboard first, then any inside it. Each comes after the one it is inside."),
      tasks: z.array(newTask(inside)).optional(),
      events: z.array(newEvent(inside)).optional(),
    }),
  },
  list_dashboards: {
    description: "Lists the saved dashboards, with their goal, how far along their tasks are and which one each is inside.",
    input: z.strictObject({ nameContains: z.string().describe("Only dashboards whose name contains this text.").optional() }),
  },
  get_dashboard: {
    description:
      "Opens one saved dashboard: its text as blocks, and the tasks, events and sub-dashboards in it and in everything inside it. Needed before changing it.",
    input: z.strictObject({ id: dashboardId }),
  },
  rework_dashboard: {
    description:
      "Proposes changes to a saved dashboard and what is in it: text, new items, changed or moved ones, and deletions. The person sees them all and has to approve them, and nothing is saved before that. Whatever you leave out stays exactly as it is. Send all of it in one call.",
    input: z.strictObject({
      id: dashboardId,
      replaces: z
        .string()
        .describe("To change something that is waiting: its ID, from get_dashboard_drafts. Send the whole new version, also what stays the same.")
        .optional(),
      changeDashboards: z
        .array(
          z.strictObject({
            id: z.string().describe("The ID of this dashboard, or of a sub-dashboard."),
            name: z.string().optional(),
            icon: z.enum(DASHBOARD_ICONS).optional(),
            goal: z.string().optional(),
            inside: moveTo,
            tags: allTags,
            edits: z
              .array(
                z.strictObject({
                  action: z
                    .enum(["replace", "insert_after", "remove"])
                    .describe('"replace" changes that block and keeps what is under it. "remove" also removes what is under it.'),
                  block: z.string().nullable().describe('The block, such as "b3", exactly as shown. Null only to insert at the start.'),
                  text: z.array(pagePart).describe("What to put there. Leave it out to remove.").optional(),
                }),
              )
              .optional()
              .describe("Changes to its text, only for the blocks that need it."),
          }),
        )
        .optional(),
      changeTasks: z
        .array(
          z.strictObject({
            id: z.string().describe("The task's ID."),
            title: z.string().optional(),
            dueDate: z.string().nullable().describe("YYYY-MM-DD, or null for no date, which also takes its time away.").optional(),
            dueTime: z.string().nullable().describe(`${dueTime} Null for no time.`).optional(),
            priority: z.enum(["normal", "high"]).optional(),
            assignee: z.enum(["me", "other", "both", "nobody"]).optional(),
            repeats: taskRepeats.nullable().describe("How it repeats, or null to stop it repeating.").optional(),
            inside: moveTo,
            tags: allTags,
          }),
        )
        .optional()
        .describe("Tasks that exist already. Also use this to bring in a task from elsewhere."),
      changeEvents: z
        .array(
          z.strictObject({
            id: z.string().describe("The event's ID."),
            title: z.string().optional(),
            start: start.optional(),
            end: eventDetails.end,
            timeZone: eventDetails.timeZone,
            person: person.optional(),
            location: z.string().optional(),
            inside: moveTo,
            tags: allTags,
          }),
        )
        .optional()
        .describe("Events that exist already. For one that repeats, this is for all its dates, and its times can't be changed here."),
      addDashboards: z.array(newDashboard(insideAny)).describe("New sub-dashboards. Each comes after the one it is inside.").optional(),
      addTasks: z.array(newTask(insideAny)).optional(),
      addEvents: z.array(newEvent(insideAny)).optional(),
      deleteTasks: z.array(z.string()).describe("IDs of tasks to delete. Only if the person asked for that, or agreed to it.").optional(),
      deleteEvents: z.array(z.string()).describe("IDs of events to delete. Only if the person asked for that, or agreed to it.").optional(),
    }),
  },
  get_dashboard_drafts: {
    description: "Shows the drafts of dashboards, and of changes to them, that are still waiting for the person's approval, in full. Needed before changing one.",
    input: z.strictObject({}),
  },
};
type ToolName = keyof typeof TOOLS;
export type Call = { [N in ToolName]: { name: N; input: z.infer<(typeof TOOLS)[N]["input"]> } }[ToolName];

/**
 * In strict mode the API holds Claude to the exact format, but it refuses every message if the
 * formats are too complex together. These have the most optional fields or came last, so they go without.
 * Nothing depends on strict mode: `parse` checks every call.
 */
const LOOSE: string[] = ["create_task", "update_task", "get_event", "create_event", "update_event", "delete_event", "edit_notes", "search_notes", "get_note", "create_note", "update_note", "delete_note", "draft_dashboard", "get_dashboard_drafts", "list_dashboards", "get_dashboard", "rework_dashboard"] satisfies ToolName[];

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

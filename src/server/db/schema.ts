import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { DashboardIcon } from "../../lib/dashboard-icons";
import { COLOR_SCHEMES } from "../../lib/appearance";
import type { Block, SavedPage } from "../../lib/page";
import { REPEATS, type Repeats, type TaskRepeats } from "../../lib/repeats";
import { TAG_COLORS } from "../../lib/tag-colors";

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => instant("created_at").notNull().defaultNow();
const updatedAt = () =>
  instant("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    color: text("color", { enum: ["blue", "gold"] }).notNull().default("blue"),
    colorScheme: text("color_scheme", { enum: COLOR_SCHEMES }).notNull().default("warm"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("users_email_normalized", sql`${t.email} = lower(btrim(${t.email}))`),
    check("users_color_known", sql`${t.color} in ('blue', 'gold')`),
    check("users_color_scheme_known", sql`${t.colorScheme} in ('warm', 'pink')`),
  ],
);

const bytes = customType<{ data: Uint8Array }>({ dataType: () => "bytea" });

/** At most one per person, already made small. A person without one has no row. */
export const profilePhotos = pgTable(
  "profile_photos",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    /** New for every photo, so its address changes and nobody keeps seeing the old one. */
    version: uuid("version").notNull().unique(),
    webp: bytes("webp").notNull(),
  },
  (t) => [check("profile_photos_size", sql`octet_length(${t.webp}) between 1 and 100000`)],
);

// sessions, accounts and verifications follow the columns Better Auth requires.
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: text("token").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: instant("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    providerId: text("provider_id").notNull(),
    accountId: text("account_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: instant("access_token_expires_at"),
    refreshTokenExpiresAt: instant("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("accounts_provider_account_unique").on(t.providerId, t.accountId),
    index("accounts_user_id_idx").on(t.userId),
  ],
);

export const verifications = pgTable(
  "verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: instant("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

export const households = pgTable("households", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Marks a household as a demo one, with the moment it ends. A household without a row here is real,
 * and nothing that deletes demo households can touch it. Only `start_demo_household()` adds rows, and
 * the app's role may only read them, so no mistake in the app can turn a real household into a demo one.
 */
export const demoHouseholds = pgTable("demo_households", {
  householdId: uuid("household_id")
    .primaryKey()
    .references(() => households.id, { onDelete: "cascade" }),
  expiresAt: instant("expires_at").notNull(),
  /** Tells visitors apart without saying who they are, so that one can't make many. See `visitorKey`. */
  visitor: text("visitor").notNull(),
});

export const householdMembers = pgTable(
  "household_members",
  {
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    joinedAt: instant("joined_at").notNull().defaultNow(),
  },
  (t) => [
    // Item tables will reference this pair, so the database itself can insist
    // that owners and assignees belong to the item's household.
    primaryKey({ columns: [t.householdId, t.userId] }),
    // One household per person.
    unique("household_members_user_id_unique").on(t.userId),
  ],
);

/** A page as the editor's blocks. Only `checkPage` makes these values. Empty until the text is converted. */
const pageColumns = () => ({
  blocks: jsonb("blocks").$type<Block[]>(),
  blocksFormat: integer("blocks_format"),
  /** The words alone, for search. */
  blocksText: text("blocks_text"),
});
/** All three or none, so the words can't be saved without the blocks they came from. */
const pageChecks = (table: string, t: Record<"blocks" | "blocksFormat" | "blocksText", AnyPgColumn>) => [
  check(`${table}_page_complete`, sql`num_nonnulls(${t.blocks}, ${t.blocksFormat}, ${t.blocksText}) in (0, 3)`),
  check(`${table}_blocks_is_list`, sql`jsonb_typeof(${t.blocks}) = 'array'`),
  check(`${table}_blocks_format_positive`, sql`${t.blocksFormat} > 0`),
  check(`${table}_blocks_text_length`, sql`char_length(${t.blocksText}) <= 100000`),
];

/**
 * A page that tasks, events and other dashboards can be placed in.
 *
 * What is placed in one points at it twice. The first key says the dashboard is in the same
 * household. The second only applies to a shared item, and points at `shared_id`, which a private
 * dashboard doesn't have. So Postgres itself refuses a shared item in a private dashboard.
 * The migration makes that second key wait until the end of the transaction, because making a
 * dashboard private and taking out its shared items are separate steps.
 */
export const dashboards = pgTable(
  "dashboards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull(),
    ownerId: uuid("owner_id").notNull(),
    // No default: code has to say which one it means.
    visibility: text("visibility", { enum: ["private", "shared"] }).notNull(),
    /** Its name. Called a title here, like every other item's, so shared code works on it. */
    title: text("title").notNull(),
    icon: text("icon").$type<DashboardIcon>().notNull(),
    goal: text("goal").notNull().default(""),
    blocks: jsonb("blocks").$type<Block[]>().notNull(),
    blocksFormat: integer("blocks_format").notNull(),
    blocksText: text("blocks_text").notNull(),
    /** The dashboard it was placed in, which may be deleted or hidden since. Never send it out as it is: see `homeOf`. */
    parentId: uuid("parent_id"),
    sharedId: uuid("shared_id").generatedAlwaysAs(sql`case when visibility = 'shared' then id end`),
    sharedParentId: uuid("shared_parent_id").generatedAlwaysAs(sql`case when visibility = 'shared' then parent_id end`),
    /** Goes up by one with every change, so a stale edit or undo can be refused. */
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: instant("deleted_at"),
  },
  (t) => [
    foreignKey({
      name: "dashboards_owner_in_household",
      columns: [t.householdId, t.ownerId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "dashboards_parent_in_household",
      columns: [t.householdId, t.parentId],
      foreignColumns: [t.householdId, t.id],
    }),
    foreignKey({
      name: "dashboards_shared_not_in_private",
      columns: [t.householdId, t.sharedParentId],
      foreignColumns: [t.householdId, t.sharedId],
    }),
    // Longer loops are refused by the access layer, which moves dashboards one at a time.
    check("dashboards_not_in_itself", sql`${t.parentId} <> ${t.id}`),
    check("dashboards_visibility_known", sql`${t.visibility} in ('private', 'shared')`),
    check("dashboards_title_length", sql`btrim(${t.title}) <> '' and char_length(${t.title}) <= 200`),
    // The access layer knows the list. Not repeated here, so a new icon needs no migration.
    check("dashboards_icon_name", sql`${t.icon} ~ '^[a-z-]{1,30}$'`),
    check("dashboards_goal_length", sql`char_length(${t.goal}) <= 500`),
    ...pageChecks("dashboards", t),
    unique("dashboards_household_id_id_unique").on(t.householdId, t.id),
    unique("dashboards_household_shared_id_unique").on(t.householdId, t.sharedId),
    index("dashboards_parent_id_idx").on(t.parentId),
  ],
);

/** An item's home dashboard. See `dashboards` for why there are two columns. */
const homeColumns = () => ({
  /** The one it was placed in, which may be deleted or hidden since. Never send it out as it is: see `homeOf`. */
  dashboardId: uuid("dashboard_id"),
  sharedDashboardId: uuid("shared_dashboard_id").generatedAlwaysAs(sql`case when visibility = 'shared' then dashboard_id end`),
});
const homeKeys = (table: string, t: Record<"householdId" | "dashboardId" | "sharedDashboardId", AnyPgColumn>) => [
  foreignKey({
    name: `${table}_dashboard_in_household`,
    columns: [t.householdId, t.dashboardId],
    foreignColumns: [dashboards.householdId, dashboards.id],
  }),
  foreignKey({
    name: `${table}_shared_not_in_private`,
    columns: [t.householdId, t.sharedDashboardId],
    foreignColumns: [dashboards.householdId, dashboards.sharedId],
  }),
  index(`${table}_dashboard_id_idx`).on(t.dashboardId),
];

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull(),
    ownerId: uuid("owner_id").notNull(),
    /** Empty means nobody in particular, unless it is for both. */
    assigneeId: uuid("assignee_id"),
    forBoth: boolean("for_both").notNull().default(false),
    // No default: code has to say which one it means.
    visibility: text("visibility", { enum: ["private", "shared"] }).notNull(),
    title: text("title").notNull(),
    /** Text from before pages had blocks. Never changed any more, and kept until its conversion is confirmed. */
    notes: text("notes").notNull().default(""),
    ...pageColumns(),
    // A plain date, kept as text, so no time zone can shift it by a day.
    dueDate: date("due_date", { mode: "string" }),
    /** "14:30", on the clock of whoever looks. Text for the same reason, and it sorts correctly. */
    dueTime: text("due_time"),
    priority: text("priority", { enum: ["normal", "high"] }).notNull().default("normal"),
    /** Goes up by one with every change, so a stale edit or undo can be refused. */
    version: integer("version").notNull().default(1),
    completedAt: instant("completed_at"),
    /** How often it comes back: every `repeatInterval` days, weeks, months or years. Empty if it happens once. */
    repeats: text("repeats", { enum: REPEATS }),
    repeatInterval: integer("repeat_interval"),
    /** The day of the month it was planned for, so the 31st returns after a shorter month. */
    repeatDay: integer("repeat_day"),
    /** The last day it may be due. Empty if it never ends. */
    repeatUntil: date("repeat_until", { mode: "string" }),
    /** The task made when this one was finished. Never sent out, because the owner may have hidden it since. */
    nextTaskId: uuid("next_task_id"),
    ...homeColumns(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: instant("deleted_at"),
  },
  (t) => [
    foreignKey({
      name: "tasks_owner_in_household",
      columns: [t.householdId, t.ownerId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "tasks_assignee_in_household",
      columns: [t.householdId, t.assigneeId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("restrict"),
    check(
      "tasks_assigned_to_other_is_shared",
      sql`${t.visibility} = 'shared' or ${t.assigneeId} is null or ${t.assigneeId} = ${t.ownerId}`,
    ),
    check(
      "tasks_for_both_is_shared",
      sql`not ${t.forBoth} or (${t.assigneeId} is null and ${t.visibility} = 'shared')`,
    ),
    check("tasks_visibility_known", sql`${t.visibility} in ('private', 'shared')`),
    check("tasks_priority_known", sql`${t.priority} in ('normal', 'high')`),
    check("tasks_title_length", sql`btrim(${t.title}) <> '' and char_length(${t.title}) <= 200`),
    check("tasks_notes_length", sql`char_length(${t.notes}) <= 100000`),
    foreignKey({
      name: "tasks_next_in_household",
      columns: [t.householdId, t.nextTaskId],
      foreignColumns: [t.householdId, t.id],
    }),
    check("tasks_due_time_known", sql`${t.dueTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
    check("tasks_due_time_has_date", sql`${t.dueTime} is null or ${t.dueDate} is not null`),
    check("tasks_repeats_known", sql`${t.repeats} in ('day', 'week', 'month', 'year')`),
    // Written so the answer is never empty, because an empty one would pass.
    check(
      "tasks_repeat_rule_complete",
      sql`case when ${t.repeats} is null
        then num_nonnulls(${t.repeatInterval}, ${t.repeatDay}, ${t.repeatUntil}) = 0
        else num_nonnulls(${t.repeatInterval}, ${t.dueDate}) = 2 and (${t.repeatDay} is not null) = (${t.repeats} in ('month', 'year'))
      end`,
    ),
    check("tasks_repeat_interval_range", sql`${t.repeatInterval} between 1 and 99`),
    check("tasks_repeat_day_range", sql`${t.repeatDay} between 1 and 31`),
    check("tasks_repeat_until_after_due", sql`${t.repeatUntil} >= ${t.dueDate}`),
    ...pageChecks("tasks", t),
    ...homeKeys("tasks", t),
    // Lets tags and links reference a task together with its household.
    unique("tasks_household_id_id_unique").on(t.householdId, t.id),
  ],
);

/** One list per household. Names are visible to both people, even if used only on private items. */
export const tags = pgTable(
  "tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    color: text("color", { enum: TAG_COLORS }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("tags_household_id_id_unique").on(t.householdId, t.id),
    uniqueIndex("tags_household_name_unique").on(t.householdId, sql`lower(${t.name})`),
    check("tags_name_length", sql`btrim(${t.name}) <> '' and char_length(${t.name}) <= 40`),
    check(
      "tags_color_known",
      sql`${t.color} in ('green', 'amber', 'coral', 'pink', 'violet', 'blue', 'brown', 'gray')`,
    ),
  ],
);

/** Both keys include the household, so a tag can't be put on another household's task. */
export const taskTags = pgTable(
  "task_tags",
  {
    householdId: uuid("household_id").notNull(),
    taskId: uuid("task_id").notNull(),
    tagId: uuid("tag_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.tagId] }),
    foreignKey({
      name: "task_tags_task_in_household",
      columns: [t.householdId, t.taskId],
      foreignColumns: [tasks.householdId, tasks.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "task_tags_tag_in_household",
      columns: [t.householdId, t.tagId],
      foreignColumns: [tags.householdId, tags.id],
    }).onDelete("cascade"),
    index("task_tags_tag_id_idx").on(t.tagId),
  ],
);

export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull(),
    ownerId: uuid("owner_id").notNull(),
    /** Who it is for. Empty means both people, which the access layer always spells out. */
    personId: uuid("person_id"),
    // No default: code has to say which one it means.
    visibility: text("visibility", { enum: ["private", "shared"] }).notNull(),
    title: text("title").notNull(),
    location: text("location").notNull().default(""),
    /** Text from before pages had blocks. Never changed any more, and kept until its conversion is confirmed. */
    page: text("page").notNull().default(""),
    ...pageColumns(),
    allDay: boolean("all_day").notNull(),
    // Timed events: exact moments, plus the time zone it was planned in.
    startsAt: instant("starts_at"),
    endsAt: instant("ends_at"),
    timeZone: text("time_zone"),
    // All-day events: plain dates, so no time zone can shift them. The end is the last day.
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    /** How often it repeats, counted from the times above. Empty if it happens once. */
    repeats: text("repeats", { enum: REPEATS }),
    /** The last day it may fall on. Empty if it never ends. */
    repeatUntil: date("repeat_until", { mode: "string" }),
    ...homeColumns(),
    /** Goes up by one with every change, so a stale edit or undo can be refused. */
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: instant("deleted_at"),
  },
  (t) => [
    foreignKey({
      name: "events_owner_in_household",
      columns: [t.householdId, t.ownerId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "events_person_in_household",
      columns: [t.householdId, t.personId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("restrict"),
    // "Is not null" matters: Postgres accepts a check whose answer is empty, so without
    // it a private event for both people would be let through.
    check(
      "events_for_other_or_both_is_shared",
      sql`${t.visibility} = 'shared' or (${t.personId} is not null and ${t.personId} = ${t.ownerId})`,
    ),
    check("events_visibility_known", sql`${t.visibility} in ('private', 'shared')`),
    check("events_title_length", sql`btrim(${t.title}) <> '' and char_length(${t.title}) <= 200`),
    check("events_location_length", sql`char_length(${t.location}) <= 200`),
    check("events_page_length", sql`char_length(${t.page}) <= 100000`),
    ...pageChecks("events", t),
    ...homeKeys("events", t),
    check(
      "events_all_day_or_timed",
      sql`case when ${t.allDay}
        then num_nonnulls(${t.startDate}, ${t.endDate}) = 2 and num_nonnulls(${t.startsAt}, ${t.endsAt}, ${t.timeZone}) = 0
        else num_nonnulls(${t.startDate}, ${t.endDate}) = 0 and num_nonnulls(${t.startsAt}, ${t.endsAt}, ${t.timeZone}) = 3
      end`,
    ),
    // One of these is always empty, and an empty answer passes.
    check("events_dates_in_order", sql`${t.endDate} >= ${t.startDate}`),
    check("events_times_in_order", sql`${t.endsAt} > ${t.startsAt}`),
    check("events_repeats_known", sql`${t.repeats} in ('day', 'week', 'month', 'year')`),
    check("events_until_needs_repeats", sql`${t.repeatUntil} is null or ${t.repeats} is not null`),
    // Lets tags and links reference an event together with its household.
    unique("events_household_id_id_unique").on(t.householdId, t.id),
  ],
);

/** Both keys include the household, so a tag can't be put on another household's event. */
export const eventTags = pgTable(
  "event_tags",
  {
    householdId: uuid("household_id").notNull(),
    eventId: uuid("event_id").notNull(),
    tagId: uuid("tag_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.tagId] }),
    foreignKey({
      name: "event_tags_event_in_household",
      columns: [t.householdId, t.eventId],
      foreignColumns: [events.householdId, events.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "event_tags_tag_in_household",
      columns: [t.householdId, t.tagId],
      foreignColumns: [tags.householdId, tags.id],
    }).onDelete("cascade"),
    index("event_tags_tag_id_idx").on(t.tagId),
  ],
);

/** When an event is, as it leaves the server. */
export type EventWhen =
  /** The end is the last day, not the day after. */
  | { allDay: true; startDate: string; endDate: string }
  /** Exact moments, plus the time zone it was planned in. The device shows them in its own zone. */
  | { allDay: false; startsAt: string; endsAt: string; timeZone: string };

/** What is different about one date of a repeating event. A field that isn't here follows the event. */
export type DateChanges = {
  title?: string;
  location?: string;
  /** Text if it was saved before pages had blocks. `original` keeps that text after a change. */
  page?: string | (SavedPage & { original?: string });
  /** A member's ID or "both", spelled out, so it can't be confused with a field that wasn't changed. */
  person?: string;
  when?: EventWhen;
  tagIds?: string[];
};

/**
 * Dates of repeating events that were changed or deleted on their own. Each belongs to its
 * event: it is reached, locked, versioned and logged only through it.
 */
export const eventDates = pgTable(
  "event_dates",
  {
    householdId: uuid("household_id").notNull(),
    eventId: uuid("event_id").notNull(),
    /** The date the rule gives, which stays the same if this one is moved. */
    date: date("date", { mode: "string" }).notNull(),
    deleted: boolean("deleted").notNull().default(false),
    changes: jsonb("changes").$type<DateChanges>().notNull().default({}),
  },
  (t) => [
    // One per date, so two people can't each save their own.
    primaryKey({ columns: [t.eventId, t.date] }),
    foreignKey({
      name: "event_dates_event_in_household",
      columns: [t.householdId, t.eventId],
      foreignColumns: [events.householdId, events.id],
    }).onDelete("cascade"),
    check("event_dates_changes_is_object", sql`jsonb_typeof(${t.changes}) = 'object'`),
    check("event_dates_says_something", sql`${t.deleted} or ${t.changes} <> '{}'::jsonb`),
    // Whether something is private is decided for the whole event. A gap would show that a date is hidden.
    check("event_dates_no_visibility", sql`not (${t.changes} ? 'visibility')`),
  ],
);

/** A title and a page. Nothing about it needs a date or a person, so it has no other fields. */
export const notes = pgTable(
  "notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull(),
    ownerId: uuid("owner_id").notNull(),
    // No default: code has to say which one it means.
    visibility: text("visibility", { enum: ["private", "shared"] }).notNull(),
    title: text("title").notNull(),
    // Never empty here, because notes have had blocks from the start.
    blocks: jsonb("blocks").$type<Block[]>().notNull(),
    blocksFormat: integer("blocks_format").notNull(),
    blocksText: text("blocks_text").notNull(),
    /** Goes up by one with every change, so a stale edit or undo can be refused. */
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: instant("deleted_at"),
  },
  (t) => [
    foreignKey({
      name: "notes_owner_in_household",
      columns: [t.householdId, t.ownerId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("restrict"),
    check("notes_visibility_known", sql`${t.visibility} in ('private', 'shared')`),
    check("notes_title_length", sql`btrim(${t.title}) <> '' and char_length(${t.title}) <= 200`),
    ...pageChecks("notes", t),
    // Lets tags and links reference a note together with its household.
    unique("notes_household_id_id_unique").on(t.householdId, t.id),
  ],
);

/** Both keys include the household, so a tag can't be put on another household's note. */
export const noteTags = pgTable(
  "note_tags",
  {
    householdId: uuid("household_id").notNull(),
    noteId: uuid("note_id").notNull(),
    tagId: uuid("tag_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.noteId, t.tagId] }),
    foreignKey({
      name: "note_tags_note_in_household",
      columns: [t.householdId, t.noteId],
      foreignColumns: [notes.householdId, notes.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "note_tags_tag_in_household",
      columns: [t.householdId, t.tagId],
      foreignColumns: [tags.householdId, tags.id],
    }).onDelete("cascade"),
    index("note_tags_tag_id_idx").on(t.tagId),
  ],
);

/** Both keys include the household, so a tag can't be put on another household's dashboard. */
export const dashboardTags = pgTable(
  "dashboard_tags",
  {
    householdId: uuid("household_id").notNull(),
    dashboardId: uuid("dashboard_id").notNull(),
    tagId: uuid("tag_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.dashboardId, t.tagId] }),
    foreignKey({
      name: "dashboard_tags_dashboard_in_household",
      columns: [t.householdId, t.dashboardId],
      foreignColumns: [dashboards.householdId, dashboards.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "dashboard_tags_tag_in_household",
      columns: [t.householdId, t.tagId],
      foreignColumns: [tags.householdId, tags.id],
    }).onDelete("cascade"),
    index("dashboard_tags_tag_id_idx").on(t.tagId),
  ],
);

/**
 * Dashboards someone keeps with their tabs. Only for that person: it isn't part of the dashboard,
 * so it changes no version and nobody else can tell. A deleted or hidden one keeps its pin, so
 * undoing or sharing again brings it back.
 */
export const dashboardPins = pgTable(
  "dashboard_pins",
  {
    householdId: uuid("household_id").notNull(),
    userId: uuid("user_id").notNull(),
    dashboardId: uuid("dashboard_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.dashboardId] }),
    foreignKey({
      name: "dashboard_pins_member",
      columns: [t.householdId, t.userId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("cascade"),
    foreignKey({
      name: "dashboard_pins_dashboard_in_household",
      columns: [t.householdId, t.dashboardId],
      foreignColumns: [dashboards.householdId, dashboards.id],
    }).onDelete("cascade"),
    index("dashboard_pins_dashboard_id_idx").on(t.dashboardId),
  ],
);

/** What can be linked. A new type adds its name here, two columns to `links`, and widens one check. */
export const LINKABLE = ["task", "event", "note", "dashboard"] as const;

/**
 * One row for each pair of items ever linked. Neither end is first: they are kept in a fixed
 * order, so the same pair can't be saved twice. Unlinking keeps the row, so it can be undone.
 * A link never changes the items or their versions. Otherwise, linking a shared item to a
 * private one would show the other person that something happened.
 */
export const links = pgTable(
  "links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull(),
    aType: text("a_type", { enum: LINKABLE }).notNull(),
    aId: uuid("a_id").notNull(),
    bType: text("b_type", { enum: LINKABLE }).notNull(),
    bId: uuid("b_id").notNull(),
    // Worked out by Postgres, so each end can have a real foreign key.
    aTaskId: uuid("a_task_id").generatedAlwaysAs(sql`case when a_type = 'task' then a_id end`),
    aEventId: uuid("a_event_id").generatedAlwaysAs(sql`case when a_type = 'event' then a_id end`),
    bTaskId: uuid("b_task_id").generatedAlwaysAs(sql`case when b_type = 'task' then b_id end`),
    bEventId: uuid("b_event_id").generatedAlwaysAs(sql`case when b_type = 'event' then b_id end`),
    aNoteId: uuid("a_note_id").generatedAlwaysAs(sql`case when a_type = 'note' then a_id end`),
    bNoteId: uuid("b_note_id").generatedAlwaysAs(sql`case when b_type = 'note' then b_id end`),
    aDashboardId: uuid("a_dashboard_id").generatedAlwaysAs(sql`case when a_type = 'dashboard' then a_id end`),
    bDashboardId: uuid("b_dashboard_id").generatedAlwaysAs(sql`case when b_type = 'dashboard' then b_id end`),
    /** Goes up by one each time it is linked or unlinked, so a stale undo can be refused. */
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    /** Set while the pair is unlinked. */
    removedAt: instant("removed_at"),
  },
  (t) => [
    foreignKey({
      name: "links_a_task_in_household",
      columns: [t.householdId, t.aTaskId],
      foreignColumns: [tasks.householdId, tasks.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "links_a_event_in_household",
      columns: [t.householdId, t.aEventId],
      foreignColumns: [events.householdId, events.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "links_b_task_in_household",
      columns: [t.householdId, t.bTaskId],
      foreignColumns: [tasks.householdId, tasks.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "links_b_event_in_household",
      columns: [t.householdId, t.bEventId],
      foreignColumns: [events.householdId, events.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "links_a_note_in_household",
      columns: [t.householdId, t.aNoteId],
      foreignColumns: [notes.householdId, notes.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "links_b_note_in_household",
      columns: [t.householdId, t.bNoteId],
      foreignColumns: [notes.householdId, notes.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "links_a_dashboard_in_household",
      columns: [t.householdId, t.aDashboardId],
      foreignColumns: [dashboards.householdId, dashboards.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "links_b_dashboard_in_household",
      columns: [t.householdId, t.bDashboardId],
      foreignColumns: [dashboards.householdId, dashboards.id],
    }).onDelete("cascade"),
    // Without this, an unknown type would leave the generated columns empty and skip the foreign keys.
    check(
      "links_types_known",
      sql`${t.aType} in ('task', 'event', 'note', 'dashboard') and ${t.bType} in ('task', 'event', 'note', 'dashboard')`,
    ),
    // Also rules out linking an item to itself. IDs are unique across types.
    check("links_ends_in_order", sql`${t.aId} < ${t.bId}`),
    unique("links_pair_unique").on(t.aId, t.bId),
    index("links_b_id_idx").on(t.bId),
  ],
);

/** Only the fields a change touched, with times as text. */
export type Snapshot = Record<string, unknown>;

/**
 * One row for every change to an item, saved in the same transaction. Rows are
 * only ever added. `item_id` has no foreign key because it can point at any item type.
 */
export const activityLog = pgTable(
  "activity_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull(),
    actorId: uuid("actor_id").notNull(),
    source: text("source", { enum: ["user", "claude"] }).notNull(),
    /** Shared by every change made from one chat message, so they can be undone together. */
    batchId: uuid("batch_id"),
    action: text("action", {
      enum: ["create", "update", "complete", "reopen", "delete", "restore", "undo"],
    }).notNull(),
    /** A link counts as an item here: its changes are logged and undone in the same way. */
    itemType: text("item_type", { enum: ["task", "event", "note", "dashboard", "link"] }).notNull(),
    itemId: uuid("item_id").notNull(),
    itemOwnerId: uuid("item_owner_id").notNull(),
    /** Private if the item was private before or after the change. Never updated later. */
    visibility: text("visibility", { enum: ["private", "shared"] }).notNull(),
    /** The version this change gave the item. */
    version: integer("version").notNull(),
    before: jsonb("before").$type<Snapshot>().notNull(),
    after: jsonb("after").$type<Snapshot>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "activity_log_actor_in_household",
      columns: [t.householdId, t.actorId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "activity_log_owner_in_household",
      columns: [t.householdId, t.itemOwnerId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("restrict"),
    check("activity_log_claude_has_batch", sql`${t.source} = 'user' or ${t.batchId} is not null`),
    check("activity_log_source_known", sql`${t.source} in ('user', 'claude')`),
    check("activity_log_visibility_known", sql`${t.visibility} in ('private', 'shared')`),
    check("activity_log_item_type_known", sql`${t.itemType} in ('task', 'event', 'note', 'dashboard', 'link')`),
    check(
      "activity_log_action_known",
      sql`${t.action} in ('create', 'update', 'complete', 'reopen', 'delete', 'restore', 'undo')`,
    ),
    // Each version of an item comes from exactly one change.
    unique("activity_log_item_version_unique").on(t.itemType, t.itemId, t.version),
    index("activity_log_household_created_idx").on(t.householdId, t.createdAt),
    index("activity_log_batch_id_idx").on(t.batchId),
  ],
);

/**
 * One row for each message and one for each reply. Always private to its user.
 * A person's message also carries how answering it went. Its ID is the batch ID
 * of every change made while answering.
 */
export const chatMessages = pgTable(
  "chat_messages",
  {
    /** Chosen by the browser for a person's message, so sending it twice can't run it twice. */
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull(),
    userId: uuid("user_id").notNull(),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    /** For a reply: the message it answers. */
    replyTo: uuid("reply_to"),
    status: text("status", { enum: ["working", "done", "failed"] }).notNull(),
    /** Why it failed. */
    problem: text("problem"),
    model: text("model"),
    /** Tokens used, so the real cost can be measured. */
    usage: jsonb("usage").$type<Record<string, number>>(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "chat_messages_user_in_household",
      columns: [t.householdId, t.userId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("restrict"),
    // Lets replies and confirmations reference a message together with its user.
    unique("chat_messages_user_id_id_unique").on(t.userId, t.id),
    foreignKey({
      name: "chat_messages_reply_to_own",
      columns: [t.userId, t.replyTo],
      foreignColumns: [t.userId, t.id],
    }).onDelete("cascade"),
    unique("chat_messages_reply_to_unique").on(t.replyTo),
    check("chat_messages_role_known", sql`${t.role} in ('user', 'assistant')`),
    check("chat_messages_status_known", sql`${t.status} in ('working', 'done', 'failed')`),
    check("chat_messages_reply_has_message", sql`(${t.role} = 'assistant') = (${t.replyTo} is not null)`),
    index("chat_messages_user_created_idx").on(t.userId, t.createdAt),
  ],
);

/** Which dates of a repeating event a change is for. */
type HeldDates = { scope: "one"; date: string } | { scope: "all"; date?: string; reset?: boolean };
/** Set for a task that repeats, so the card can say what else deleting or moving it does. */
type Repeating = { repeating?: true };
type OnDates = {
  dates?: HeldDates;
  /** The event, or its one date, when this was asked for. The card says from this exactly what is affected. */
  about?: { when: EventWhen; repeats: Repeats };
};

/** A change that waits for a button press. Worked out by the server, not copied from the model. */
export type HeldChange = { type: "task" | "event" | "note" } & (
  | { action: "create"; input: Record<string, unknown>; newTags?: string[] }
  /** `resets` is how many dates changed on their own go back to normal. */
  | ({ action: "update"; id: string; version: number; changes: Record<string, unknown>; newTags?: string[]; resets?: number } & OnDates & Repeating)
  | { action: "complete"; id: string; completed: boolean }
  | ({ action: "delete"; id: string } & OnDates & Repeating)
  /** Creates these tags if they still don't exist, and adds them to the item. */
  | ({ action: "tag"; id: string; newTags: string[] } & OnDates)
);
/**
 * A whole dashboard that Claude drafted, exactly as it would be saved. Nothing in it exists yet, so
 * `inside` is a position in `dashboards`, and tags are names, also in the settings of live blocks.
 */
export type DashboardPlan = {
  visibility: "private" | "shared";
  /** The first is the main one. Each comes after the one it is inside. */
  dashboards: { title: string; icon: DashboardIcon; goal: string; inside: number | null; page: Block[]; tags: string[] }[];
  tasks: {
    title: string;
    inside: number;
    dueDate: string | null;
    /** Left out if it has none, as in drafts from before tasks had times. */
    dueTime?: string;
    priority: "normal" | "high";
    assigneeId: string | null;
    /** Left out if it happens once, as in drafts saved before tasks could repeat. */
    repeats?: TaskRepeats;
    page: Block[];
    tags: string[];
  }[];
  events: {
    title: string;
    inside: number;
    when: { allDay: true; startDate: string; endDate: string } | { allDay: false; start: string; end: string; timeZone: string };
    person: string;
    location: string;
    repeats: Repeats | null;
    page: Block[];
    tags: string[];
  }[];
};
export type HeldPlan = { type: "dashboard"; action: "build"; plan: DashboardPlan };

/** A dashboard that is saved already, by its ID, or the position of a new one in `dashboards`. */
export type PlanPlace = string | number;
type Placed<Part extends "dashboards" | "tasks" | "events"> = Omit<DashboardPlan[Part][number], "inside"> & {
  visibility: "private" | "shared";
  inside: PlanPlace;
};
/**
 * Changes to a saved dashboard and what is in it, approved together. The first three lists are new.
 * Anything it doesn't mention stays as it is, and nothing is deleted unless it is in `deleted`.
 */
export type DashboardRework = {
  id: string;
  dashboards: Placed<"dashboards">[];
  tasks: Placed<"tasks">[];
  events: Placed<"events">[];
  /** Existing items. `changes` also has `tags`, as names, and `inside`, which is null for none. */
  changed: ({
    type: "dashboard" | "task" | "event";
    id: string;
    version: number;
    changes: Record<string, unknown>;
    /** An event that repeats, so this is for all its dates. */
    repeats?: true;
    /** The text it takes away, for the card. */
    removes?: string[];
  } & Repeating)[];
  deleted: ({ type: "task" | "event"; id: string; version: number; repeats?: true } & Repeating)[];
};
export type HeldRework = { type: "dashboard"; action: "rework"; plan: DashboardRework };

/** How changes were saved before events. Only tasks could be held. */
export type OldHeldChange =
  | { action: "create"; input: Record<string, unknown> }
  | { action: "update"; taskId: string; version: number; changes: Record<string, unknown> }
  | { action: "complete"; taskId: string; completed: boolean }
  | { action: "delete"; taskId: string };

export const chatConfirmations = pgTable(
  "chat_confirmations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull(),
    userId: uuid("user_id").notNull(),
    messageId: uuid("message_id").notNull(),
    changes: jsonb("changes").$type<(HeldChange | OldHeldChange | HeldPlan | HeldRework)[]>().notNull(),
    status: text("status", { enum: ["pending", "approved", "declined", "replaced"] }).notNull().default("pending"),
    createdAt: createdAt(),
    decidedAt: instant("decided_at"),
  },
  (t) => [
    foreignKey({
      name: "chat_confirmations_user_in_household",
      columns: [t.householdId, t.userId],
      foreignColumns: [householdMembers.householdId, householdMembers.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "chat_confirmations_own_message",
      columns: [t.userId, t.messageId],
      foreignColumns: [chatMessages.userId, chatMessages.id],
    }).onDelete("cascade"),
    // One card per message, however many steps asked for one.
    unique("chat_confirmations_message_unique").on(t.messageId),
    check("chat_confirmations_status_known", sql`${t.status} in ('pending', 'approved', 'declined', 'replaced')`),
  ],
);

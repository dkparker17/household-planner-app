import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseAllowlist } from "@/server/allowlist";
import { withViewer } from "@/server/data/access";
import { startMessage } from "@/server/data/chat";
import { createDashboard, pinDashboard } from "@/server/data/dashboards";
import { createEvent } from "@/server/data/events";
import { setLinked } from "@/server/data/links";
import { createNote } from "@/server/data/notes";
import { createTag, listTags } from "@/server/data/tags";
import { createTask } from "@/server/data/tasks";
import { resolveViewer, type Viewer } from "@/server/data/viewer";
import { activityLog, tags, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { createTestDb } from "./helpers/db";
import { signIn, testAuth } from "./helpers/google";
import { addHousehold } from "./helpers/household";

// What Postgres itself refuses. Every query here leaves out the app's own filter on purpose, as a
// mistake would. The rest of the tests show that both barriers together still let the app work.

let db: Database;
let owner: Viewer;
let other: Viewer;
let outsider: Viewer;
let secret: string;
let shared: string;

/** Read before there is a viewer, or by sign-in. Everything else must have rules. */
const WITHOUT_RULES = ["accounts", "demo_households", "household_members", "households", "profile_photos", "sessions", "users", "verifications"];

const rowsOf = async (tx: Database, table: string) =>
  ((await tx.execute(sql`select * from ${sql.identifier(table)}`)) as unknown as { rows: Record<string, unknown>[] }).rows;
const seenBy = (viewer: Viewer, table: string) => withViewer(db, viewer, (tx) => rowsOf(tx, table));
const publicTables = async () =>
  (
    (await db.execute(sql`select relname as name, relrowsecurity as ruled from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`)) as unknown as {
      rows: { name: string; ruled: boolean }[];
    }
  ).rows;
/** Postgres's own words, which Drizzle keeps inside its error. */
const refusal = (work: Promise<unknown>) => work.then(() => "allowed", (error: Error) => String((error.cause as Error)?.message ?? error.message));

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [owner, other] = await addHousehold(db, "Alex", "Sam");
  [outsider] = await addHousehold(db, "Outsider");
  const tag = await createTag(db, owner, { name: "Home", color: "blue" });
  if (!tag.ok) throw new Error(tag.reason);
  const ids = [];
  for (const visibility of ["private", "shared"] as const) {
    const given = { title: `A ${visibility} one`, visibility, tagIds: [tag.tag.id] };
    const task = await createTask(db, owner, given);
    const event = await createEvent(db, owner, {
      ...given,
      person: visibility === "private" ? owner.userId : "both",
      when: { allDay: true, startDate: "2027-01-05", endDate: "2027-01-05" },
    });
    const note = await createNote(db, owner, given);
    const dashboard = await createDashboard(db, owner, { ...given, icon: "home" });
    if (!task.ok || !event.ok || !note.ok || !dashboard.ok) throw new Error("setup");
    await db.execute(
      sql`insert into event_dates (household_id, event_id, date, changes) values (${owner.householdId}, ${event.event.id}, '2027-01-05', '{"title": "Moved"}')`,
    );
    await setLinked(db, owner, { type: "task", id: task.task.id }, { type: "note", id: note.note.id }, true);
    await pinDashboard(db, owner, dashboard.dashboard.id, true);
    ids.push(task.task.id);
  }
  [secret, shared] = ids;
  const messageId = crypto.randomUUID();
  await startMessage(db, owner, { id: messageId, text: "Hello" });
  await db.execute(
    sql`insert into chat_confirmations (household_id, user_id, message_id, changes) values (${owner.householdId}, ${owner.userId}, ${messageId}, '[]')`,
  );
});

describe("the database's own rules", () => {
  it("cover every table, except the ones sign-in needs", async () => {
    const without = (await publicTables()).filter((table) => !table.ruled).map((table) => table.name);
    expect(without).toEqual(WITHOUT_RULES);
  });

  it("show nothing when nobody said who is asking", async () => {
    for (const { name, ruled } of await publicTables()) {
      if (!ruled) continue;
      expect(await rowsOf(db, name), `${name} has something to hide`).not.toEqual([]);
      expect(await db.transaction((tx) => rowsOf(tx, name)), name).toEqual([]);
    }
  });

  it("show another household nothing, even without the app's filter", async () => {
    for (const { name, ruled } of await publicTables()) {
      if (!ruled) continue;
      expect(await seenBy(owner, name), name).not.toEqual([]);
      expect(await seenBy(outsider, name), name).toEqual([]);
    }
  });

  it("show the other member only what is shared", async () => {
    for (const name of ["tasks", "events", "notes", "dashboards"]) {
      expect((await seenBy(owner, name)).map((row) => row.visibility).sort(), name).toEqual(["private", "shared"]);
      expect((await seenBy(other, name)).map((row) => row.visibility), name).toEqual(["shared"]);
    }
    for (const name of ["task_tags", "event_tags", "note_tags", "dashboard_tags", "event_dates"]) {
      expect([(await seenBy(owner, name)).length, (await seenBy(other, name)).length], name).toEqual([2, 1]);
    }
    expect((await seenBy(other, "activity_log")).filter((row) => row.visibility === "private")).toEqual([]);
    for (const name of ["chat_messages", "chat_confirmations", "dashboard_pins"]) expect(await seenBy(other, name), name).toEqual([]);
  });

  it("change nothing that is hidden", async () => {
    for (const viewer of [other, outsider]) {
      expect(await withViewer(db, viewer, (tx) => tx.update(tasks).set({ title: "Changed" }).where(eq(tasks.id, secret)).returning())).toEqual([]);
    }
    expect(await withViewer(db, outsider, (tx) => tx.update(tasks).set({ title: "Changed" }).returning())).toEqual([]);
    expect(await withViewer(db, outsider, (tx) => tx.delete(tags).returning())).toEqual([]);
    expect((await db.select().from(tasks).where(eq(tasks.id, secret)))[0].title).toBe("A private one");
  });

  it("refuse adding to another household, or hiding something as someone else's", async () => {
    const task = { title: "Planted", visibility: "shared" as const, ownerId: owner.userId, householdId: owner.householdId };
    expect(await refusal(withViewer(db, outsider, (tx) => tx.insert(tasks).values(task)))).toMatch(/row-level security/);
    const hide = (tx: Database) => tx.update(tasks).set({ visibility: "private" }).where(eq(tasks.id, shared));
    expect(await refusal(withViewer(db, other, hide))).toMatch(/row-level security/);
    expect(await refusal(withViewer(db, owner, hide))).toBe("allowed");
  });

  it("keep the activity log as it was written, and in the writer's own name", async () => {
    expect(await refusal(withViewer(db, owner, (tx) => tx.delete(activityLog)))).toMatch(/permission denied/);
    expect(await refusal(withViewer(db, owner, (tx) => tx.update(activityLog).set({ source: "claude" })))).toMatch(/permission denied/);
    const [{ id: _id, ...entry }] = await db.select().from(activityLog).where(eq(activityLog.itemId, shared));
    const add = (tx: Database) => tx.insert(activityLog).values({ ...entry, version: 99 });
    expect(await refusal(withViewer(db, other, add))).toMatch(/row-level security/);
    expect(await refusal(withViewer(db, owner, add))).toBe("allowed");
  });

  it("forget who was asking when the transaction ends", async () => {
    expect(await seenBy(owner, "tasks")).toHaveLength(2);
    expect(await db.transaction((tx) => rowsOf(tx, "tasks"))).toEqual([]);
  });

  it("say only whether a next task exists, and only in the same household", async () => {
    const exists = (viewer: Viewer, id: string) =>
      withViewer(db, viewer, async (tx) => (await tx.select({ found: sql<boolean>`lock_next_task(${id})` }).from(sql`(select 1) one`))[0].found);
    expect(await exists(other, secret)).toBe(true);
    expect(await exists(other, crypto.randomUUID())).toBe(false);
    expect(await exists(outsider, secret)).toBe(false);
    expect(await exists(outsider, shared)).toBe(false);
  });
});

describe("the app's role", () => {
  it("can't skip the rules, own a table, or sign in before it is given a password", async () => {
    const { rows } = (await db.execute(sql`
      select rolsuper, rolbypassrls, rolcreaterole, rolcanlogin,
        (select count(*)::int from pg_class where relowner = pg_roles.oid) as owns
      from pg_roles where rolname = 'planner_app'`)) as unknown as { rows: unknown[] };
    expect(rows).toEqual([{ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcanlogin: false, owns: 0 }]);
  });

  it("is what the other tests run the access layer as", async () => {
    const own = await createTestDb();
    const [viewer] = await addHousehold(own, "Alex");
    expect(await listTags(own, viewer)).toEqual([]);
    await own.execute(sql`revoke select on tags from planner_app`);
    expect(await refusal(listTags(own, viewer))).toMatch(/permission denied/);
  });

  it("is enough to sign in, join the household and be signed out", async () => {
    const own = await createTestDb();
    await own.execute(sql`set role planner_app`);
    const allowlist = parseAllowlist("alex@example.com, sam@example.com");
    const auth = testAuth(own, allowlist);
    const { headers } = await signIn(auth, { sub: "g-alex", email: "alex@example.com", name: "Alex" });
    expect(await resolveViewer({ db: own, auth, allowlist }, headers)).toMatchObject({ ok: true });
    await signIn(auth, { sub: "g-alex", email: "alex@example.com", name: "Alex" }); // The second time takes another path.
    expect(await resolveViewer({ db: own, auth, allowlist: parseAllowlist("sam@example.com") }, headers)).toEqual({ ok: false, reason: "not_allowed" });
    expect((await auth.api.signOut({ headers })).success).toBe(true);
  });
});

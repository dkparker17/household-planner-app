import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { startMessage } from "@/server/data/chat";
import { isDemoFull, removeExpiredDemos, startDemo } from "@/server/data/demo";
import { createTag, listTags } from "@/server/data/tags";
import { createTask, listTasks, updateTask } from "@/server/data/tasks";
import { otherDemoPerson, startDemoHousehold, type Viewer } from "@/server/data/viewer";
import { activityLog, demoHouseholds, households, tasks, users } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { visitorKey } from "@/server/demo-visitor";
import { createTestDb } from "./helpers/db";
import { endDemo, newDemo, signInAs, testDemoAuth, VISITOR } from "./helpers/demo";
import { addHousehold } from "./helpers/household";

let db: Database;
beforeEach(async () => {
  db = await createTestDb();
});

const asTheAppsRole = <T>(run: (tx: Database) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.execute(sql`set local role planner_app`);
    return run(tx);
  });
const start = async (visitor: string) => {
  const started = await startDemoHousehold(db, visitor);
  return started.ok ? "started" : started.reason;
};
const each = async (count: number, visitor: (i: number) => string) => {
  for (let i = 0; i < count; i += 1) expect(await start(visitor(i))).toBe("started");
};
/** As if the households so far had been made a while ago. */
const minutesLater = (minutes: number) => db.execute(sql`update demo_households set expires_at = expires_at - make_interval(mins => ${minutes})`);
/** Every table with a column that names a household, and how many rows it has for this one. */
async function rowsOf(householdId: string) {
  const { rows } = (await db.execute(
    sql`select table_name as name from information_schema.columns where table_schema = 'public' and column_name = 'household_id'`,
  )) as unknown as { rows: { name: string }[] };
  const counts: Record<string, number> = {};
  for (const { name } of rows) counts[name] = await db.$count(sql`${sql.identifier(name)}`, sql`household_id = ${householdId}`);
  return counts;
}

describe("how many demos there can be", () => {
  it("is five a day for one visitor", async () => {
    await each(5, () => "a");
    expect(await start("a")).toBe("demo_visitor_limit");
    expect(await start("b")).toBe("started");
    expect(await startDemo(db, "a", VISITOR)).toEqual({ ok: false, reason: "demo_visitor_limit" });
    await minutesLater(24 * 60);
    expect(await start("a")).toBe("started");
  });

  it("is ten in ten minutes for everyone together", async () => {
    await each(10, String);
    expect(await start("next")).toBe("demo_busy");
    await minutesLater(11);
    expect(await start("next")).toBe("started");
  });

  it("is fifty at a time, and one that ends makes room", async () => {
    for (let round = 0; round < 5; round += 1) {
      await each(10, (i) => `${round}-${i}`);
      await minutesLater(11);
    }
    expect(await start("next")).toBe("demo_all_taken");
    await db.execute(sql`update demo_households set expires_at = now() where household_id in (select household_id from demo_households limit 1)`);
    expect(await start("next")).toBe("started");
    expect(await db.$count(demoHouseholds)).toBe(50);
  });

  it("is none once the database is half full", async () => {
    await db.execute(sql`create or replace function demo_storage_full() returns boolean language sql as 'select true'`);
    expect(await start("a")).toBe("demo_all_taken");
  });
});

describe("how much one demo household can hold", () => {
  let alex: Viewer;
  beforeEach(async () => {
    alex = await newDemo(db);
  });
  const fill = (viewer: Viewer, upTo: number) =>
    db.execute(sql`insert into activity_log (household_id, actor_id, source, action, item_type, item_id, item_owner_id, visibility, version, before, after)
      select ${viewer.householdId}, ${viewer.userId}, 'user', 'create', 'task', gen_random_uuid(), ${viewer.userId}, 'private', 1, '{}', '{}'
      from generate_series(1, ${upTo}::int - (select count(*)::int from activity_log where household_id = ${viewer.householdId}))`);
  const failure = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => error);

  it("is 500 changes, and the one too many leaves nothing behind", async () => {
    await fill(alex, 499);
    const last = await createTask(db, alex, { title: "Number 500", visibility: "private" });
    if (!last.ok) throw new Error(last.reason);
    const before = await db.$count(tasks);
    for (const change of [
      createTask(db, alex, { title: "One too many", visibility: "private" }),
      updateTask(db, alex, last.task.id, last.task.version, { title: "Renamed" }),
    ]) {
      expect(isDemoFull(await failure(change))).toBe(true);
    }
    expect(await db.$count(tasks)).toBe(before);
    expect((await listTasks(db, alex)).find((task) => task.id === last.task.id)?.title).toBe("Number 500");
  });

  it("counts both people together, but no other household", async () => {
    await fill(alex, 500);
    const sam = { ...alex, userId: (await otherDemoPerson(db, alex))! };
    expect(isDemoFull(await failure(createTask(db, sam, { title: "Sam’s", visibility: "private" })))).toBe(true);
    expect(await createTask(db, await newDemo(db), { title: "Someone else’s", visibility: "private" })).toMatchObject({ ok: true });
  });

  it("is 40 tags", async () => {
    for (let i = (await listTags(db, alex)).length; i < 40; i += 1) expect(await createTag(db, alex, { name: `Tag ${i}`, color: "blue" })).toMatchObject({ ok: true });
    expect(isDemoFull(await failure(createTag(db, alex, { name: "One too many", color: "blue" })))).toBe(true);
  });

  it("is nothing more once the database is half full", async () => {
    await db.execute(sql`create or replace function demo_storage_full() returns boolean language sql as 'select true'`);
    expect(isDemoFull(await failure(createTask(db, alex, { title: "No room", visibility: "private" })))).toBe(true);
  });

  it("never limits a real household", async () => {
    const [real] = await addHousehold(db, "Real");
    await fill(real, 600);
    await db.execute(sql`create or replace function demo_storage_full() returns boolean language sql as 'select true'`);
    expect(await createTask(db, real, { title: "Number 601", visibility: "private" })).toMatchObject({ ok: true });
  });

  it("only mistakes that one refusal for being full", () => {
    expect(isDemoFull(new Error("outer", { cause: Object.assign(new Error("inner"), { code: "23505" }) }))).toBe(false);
    expect(isDemoFull(null)).toBe(false);
  });
});

describe("cleaning up", () => {
  it("deletes everything of a demo that has ended, and nothing else", async () => {
    const [ended, going] = [await newDemo(db), await newDemo(db)];
    const [real] = await addHousehold(db, "Real");
    await createTask(db, real, { title: "Real", visibility: "private" });
    // Kinds the sample doesn't have, so that a table can't be forgotten.
    const messageId = crypto.randomUUID();
    await startMessage(db, ended, { id: messageId, text: "Hello" });
    await db.execute(sql`insert into chat_confirmations (household_id, user_id, message_id, changes) values (${ended.householdId}, ${ended.userId}, ${messageId}, '[]')`);
    await db.execute(sql`insert into event_dates (household_id, event_id, date, deleted) select household_id, id, '2027-03-17', true from events where household_id = ${ended.householdId} limit 1`);
    await signInAs(testDemoAuth(db), ended.userId);
    for (const [name, count] of Object.entries(await rowsOf(ended.householdId))) expect(count, `${name} has something to delete`).toBeGreaterThan(0);
    const others = [await rowsOf(going.householdId), await rowsOf(real.householdId)];

    await endDemo(db, ended);
    expect(await asTheAppsRole(removeExpiredDemos)).toBe(1);

    expect(Object.values(await rowsOf(ended.householdId)).every((count) => count === 0)).toBe(true);
    expect(await db.$count(households)).toBe(2);
    expect(await db.$count(users)).toBe(3);
    expect(await db.$count(sql`sessions`)).toBe(0);
    expect([await rowsOf(going.householdId), await rowsOf(real.householdId)]).toEqual(others);
    expect(await removeExpiredDemos(db)).toBe(0);
  });

  it("happens whenever someone starts a new one", async () => {
    const ended = await newDemo(db);
    await endDemo(db, ended);
    await newDemo(db);
    expect(await db.$count(households, eq(households.id, ended.householdId))).toBe(0);
    expect(await db.$count(activityLog, eq(activityLog.householdId, ended.householdId))).toBe(0);
  });
});

describe("telling visitors apart", () => {
  const key = (address: string, secret = "secret") => visitorKey(new Headers({ "x-real-ip": address }), secret);

  it("keeps no address, and needs the app's secret", () => {
    expect(key("203.0.113.7")).toMatch(/^[0-9a-f]{32}$/);
    expect(key("203.0.113.7")).toBe(key("203.0.113.7"));
    expect(key("203.0.113.7")).not.toBe(key("203.0.113.8"));
    expect(key("203.0.113.7")).not.toBe(key("203.0.113.7", "another secret"));
  });

  it("counts all addresses of one IPv6 network as one visitor", () => {
    const one = key("2001:db8:1:2::1");
    for (const same of ["2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:0DB8:0001:0002:0:0:0:9"]) expect(key(same)).toBe(one);
    expect(key("2001:db8:1:3::1")).not.toBe(one);
    expect(key("::1")).toBe(key("::2"));
  });
});

describe("the bot check", () => {
  async function check(settings: Record<string, string>, answer: () => Promise<unknown>) {
    vi.resetModules();
    vi.doMock("botid/server", () => ({ checkBotId: answer }));
    vi.doMock("@/server/env", () => ({ getEnv: () => ({ BETTER_AUTH_URL: settings.url }) }));
    vi.stubEnv("VERCEL", settings.vercel ?? "");
    vi.stubEnv("VERCEL_ENV", "");
    const silent = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      return await (await import("@/server/bot-check")).looksHuman();
    } finally {
      silent.mockRestore();
      vi.unstubAllEnvs();
      vi.doUnmock("botid/server");
      vi.doUnmock("@/server/env");
    }
  }
  const [human, bot] = [async () => ({ isBot: false }), async () => ({ isBot: true })];
  const broken = async () => {
    throw new Error("no answer");
  };

  it("lets people in, and neither bots nor anyone it can't judge", async () => {
    const url = "https://demo.example.com";
    expect([await check({ url }, human), await check({ url }, bot), await check({ url }, broken)]).toEqual([true, false, false]);
  });

  it("is left out only on this computer", async () => {
    const url = "http://localhost:3001";
    expect(await check({ url }, bot)).toBe(true);
    expect(await check({ url, vercel: "1" }, bot)).toBe(false);
  });
});

describe("Vercel's settings", () => {
  async function read(demo: string) {
    vi.resetModules();
    vi.stubEnv("DEMO_MODE", demo);
    try {
      return (await import("../vercel")).config;
    } finally {
      vi.unstubAllEnvs();
    }
  }

  it("only give the demo a daily clean-up", async () => {
    const buildCommand = "npm run db:migrate && npm run build";
    expect(await read("")).toEqual({ buildCommand });
    expect(await read("on")).toMatchObject({ buildCommand, crons: [{ path: "/api/demo/cleanup" }] });
  });
});

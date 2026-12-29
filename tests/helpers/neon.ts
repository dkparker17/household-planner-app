import { existsSync } from "node:fs";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";
import { assertDatabaseMatchesEnvironment } from "@/server/db/guard";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/types";

function devUrls() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const { DATABASE_URL, DATABASE_URL_UNPOOLED, PRODUCTION_DATABASE_HOST } = process.env;
  if (!DATABASE_URL || !DATABASE_URL_UNPOOLED || !PRODUCTION_DATABASE_HOST) {
    throw new Error("Set DATABASE_URL, DATABASE_URL_UNPOOLED and PRODUCTION_DATABASE_HOST in .env.local.");
  }
  for (const url of [DATABASE_URL, DATABASE_URL_UNPOOLED]) {
    assertDatabaseMatchesEnvironment(url, { PRODUCTION_DATABASE_HOST });
  }
  if (!new URL(DATABASE_URL).hostname.split(".")[0].endsWith("-pooler")) {
    throw new Error("DATABASE_URL must be Neon's pooled connection string for this test.");
  }
  return { pooled: DATABASE_URL, direct: DATABASE_URL_UNPOOLED };
}

async function asAdmin(url: string, run: (client: Client) => Promise<unknown>) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

/**
 * In-process Postgres has one connection, so it can't show a real race. This opens
 * separate connections through Neon's pooler, as separate Vercel instances would.
 * It works in its own temporary database on the dev branch, so existing dev data
 * is never touched. Call `drop` when finished.
 */
export async function createNeonTestDb(connections: number) {
  const { pooled, direct } = devUrls();
  const name = `planner_test_${crypto.randomUUID().replaceAll("-", "")}`;
  const inTestDatabase = (url: string) => Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const pools: Pool[] = [];
  const drop = async () => {
    await Promise.all(pools.map((pool) => pool.end()));
    await asAdmin(direct, (c) => c.query(`drop database if exists "${name}" with (force)`));
  };

  await asAdmin(direct, (c) => c.query(`create database "${name}"`));
  try {
    await asAdmin(inTestDatabase(direct), (c) => migrate(drizzle(c), { migrationsFolder: "./drizzle" }));
    const instances: Database[] = Array.from({ length: connections }, () => {
      const pool = new Pool({ connectionString: inTestDatabase(pooled), max: 3 });
      pools.push(pool);
      return drizzle(pool, { schema });
    });
    // Open every connection now, so connection setup doesn't stagger the race.
    await Promise.all(instances.map((db) => db.execute(sql`select 1`)));
    return { instances, drop };
  } catch (error) {
    await drop();
    throw error;
  }
}

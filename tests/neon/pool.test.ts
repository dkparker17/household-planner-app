import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { expect, it, vi } from "vitest";
import { createPool } from "@/server/db/pool";
import { devUrls } from "../helpers/neon";

it("loses only the request whose connection dropped", async () => {
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  const escaped = vi.fn();
  process.on("uncaughtException", escaped);
  const url = devUrls().direct;
  const [pool, other] = [createPool(url), createPool(url)];
  const drop = async (pid: unknown) => {
    const before = warned.mock.calls.length;
    await other.query("select pg_terminate_backend($1)", [pid]);
    await vi.waitFor(() => expect(warned.mock.calls.length).toBeGreaterThan(before), 5000);
  };
  try {
    const { rows } = await pool.query("select pg_backend_pid() as pid");
    await drop(rows[0].pid); // Idle.
    const request = drizzle(pool).transaction(async (tx) => {
      const { rows } = await tx.execute(sql`select pg_backend_pid() as pid`);
      await drop(rows[0].pid);
      await tx.execute(sql`select 1`);
    });
    await expect(request).rejects.toThrow();
    expect((await pool.query("select 1 as one")).rows).toEqual([{ one: 1 }]);
    expect(escaped).not.toHaveBeenCalled();
  } finally {
    process.off("uncaughtException", escaped);
    warned.mockRestore();
    await Promise.all([pool.end(), other.end()]);
  }
});

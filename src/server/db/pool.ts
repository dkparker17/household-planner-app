import { Pool } from "pg";

/**
 * Neon closes connections when it goes to sleep, and networks drop them. The query that was running
 * fails on its own, and the pool replaces the connection. But Node treats an "error" event that nobody
 * listens to as a crash of the whole server, which would end other people's requests too.
 */
export function createPool(connectionString: string): Pool {
  const pool = new Pool({ connectionString, max: 5 });
  const lost = (error: Error) => console.warn("Lost a database connection:", error.message);
  pool.on("error", lost); // While it was idle.
  pool.on("connect", (client) => client.on("error", lost)); // While a request was using it.
  return pool;
}

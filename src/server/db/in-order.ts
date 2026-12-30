/**
 * Runs queries one after another. Everything one request asks for shares a transaction, so a single
 * connection, and a connection can only do one thing at a time. Use it where Promise.all would be
 * used otherwise: a lint rule refuses that here.
 */
export async function inOrder<T extends unknown[]>(queries: { [K in keyof T]: () => PromiseLike<T[K]> }): Promise<T> {
  const results: unknown[] = [];
  for (const query of queries) results.push(await query());
  return results as T;
}

/** Neon's pooled and direct hosts differ only by a "-pooler" suffix on the first label. */
function databaseHost(value: string): string {
  const host = value.includes("://") ? new URL(value).hostname : value.trim();
  const [first, ...rest] = host.toLowerCase().split(".");
  return [first.replace(/-pooler$/, ""), ...rest].join(".");
}

type GuardEnv = Record<string, string | undefined>;

/**
 * Only the Vercel production deployment may use the production database, and it
 * may use nothing else. This compares real hosts, so a connection string pasted
 * into the wrong Vercel environment stops the app instead of exposing data.
 */
export function assertDatabaseMatchesEnvironment(connectionString: string, env: GuardEnv): void {
  const productionHost = env.PRODUCTION_DATABASE_HOST?.trim();
  if (!productionHost) {
    // On Vercel we must be able to tell the databases apart, so fail closed.
    if (env.VERCEL_ENV) throw new Error("PRODUCTION_DATABASE_HOST must be set on Vercel.");
    return;
  }
  const isProductionDatabase = databaseHost(connectionString) === databaseHost(productionHost);
  const isProductionDeployment = env.VERCEL_ENV === "production";
  if (isProductionDatabase && !isProductionDeployment) {
    throw new Error("Refusing to use the production database outside production.");
  }
  if (!isProductionDatabase && isProductionDeployment) {
    throw new Error("Production is not pointed at the production database.");
  }
}

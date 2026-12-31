/**
 * One Neon database answers to several hostnames: direct, "-pooler", and
 * per-compute ("ep-old-bird-abc123-tvs"). All start with the same endpoint ID,
 * so that is what identifies the database.
 */
function databaseId(value: string): string {
  const host = (value.includes("://") ? new URL(value).hostname : value.trim()).toLowerCase();
  if (!host.endsWith(".neon.tech")) return host;
  const endpoint = /^ep-[a-z]+-[a-z]+-[a-z0-9]+/.exec(host);
  if (!endpoint) throw new Error("Unrecognized Neon hostname.");
  return endpoint[0];
}

export const isSameDatabase = (one: string, other: string) => databaseId(one) === databaseId(other);

type GuardEnv = Record<string, string | undefined>;

/**
 * Only the Vercel production deployment may use the production database, and it
 * may use nothing else. This compares real endpoints, so a connection string pasted
 * into the wrong Vercel environment stops the app instead of exposing data.
 */
export function assertDatabaseMatchesEnvironment(connectionString: string, env: GuardEnv): void {
  const productionHost = env.PRODUCTION_DATABASE_HOST?.trim();
  if (!productionHost) {
    // On Vercel we must be able to tell the databases apart, so fail closed.
    if (env.VERCEL_ENV) throw new Error("PRODUCTION_DATABASE_HOST must be set on Vercel.");
    return;
  }
  const isProductionDatabase = isSameDatabase(connectionString, productionHost);
  const isProductionDeployment = env.VERCEL_ENV === "production";
  if (isProductionDatabase && !isProductionDeployment) {
    throw new Error("Refusing to use the production database outside production.");
  }
  if (!isProductionDatabase && isProductionDeployment) {
    throw new Error("Production is not pointed at the production database.");
  }
}

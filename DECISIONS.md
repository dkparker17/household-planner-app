# Decisions

Each entry says what was chosen, what was rejected, why, and what it costs us.

## 1. One server-side access layer enforces permissions

**Chosen:** all data goes through `src/server/data`. Each function works out who is asking from the session, then puts the permission filter inside the SQL query. A lint rule stops UI code importing the database.

**Rejected:** checks in each page or action (easy to forget one), and checks in `proxy.ts` only (Next.js advises against using it as the only defence).

**Why:** the UI and, later, Claude's tools use the same functions, so Claude can't have wider access than the person using it. IDs from the browser or the model are never used to decide who is asking.

**Cost:** every query must be written with the filter. Tests are what prove it.

## 2. No Postgres row-level security yet

**Status: revisit before Milestone 6.**

**Chosen:** access rules live in the application, backed by tests.

**Rejected for now:** row-level security (RLS), where Postgres itself filters rows.

**Why:** RLS needs a separate database role that can't bypass it, and the user's ID set inside a transaction for every query. With two users and one access layer, that is a lot of machinery that can itself be misconfigured.

**Cost:** there is no second barrier. A query that forgets its filter could leak private items.

**What to ask before Milestone 6:** has the number of queries grown past what we can review? Has any test caught a missing filter? The demo has its own database, so it can't expose household data, but it will have strangers using it.

## 3. Better Auth with Google sign-in

**Chosen:** Better Auth, with sessions stored in our database.

**Rejected:** Auth.js, whose v5 is still published as a beta and whose maintainers now recommend Better Auth for new projects. Hand-written auth was ruled out by the spec.

**Details worth knowing:**
- Sessions are read from the database on every request, with no cookie cache. That costs a query but makes revoking immediate.
- Sessions last a fixed 30 days, because Server Components can't refresh the cookie.
- Google's tokens are discarded. We need proof of identity, not access to Google's APIs.
- Account linking is off, so one Google account maps to one user.

## 4. The allowlist is checked three times

1. When Google returns, against the verified email, before any user is stored.
2. When a session is created, whatever the sign-in path.
3. On every request, which also ends all sessions of anyone removed from the list.

Emails are trimmed and lowercased on both sides, and a database constraint rejects any stored email that isn't. A list that is empty, malformed or longer than two stops the app rather than guessing.

Refusals redirect with `error=not_allowed` and log `[auth] sign-in refused by allowlist`. Google's own test-user block never reaches our server, so that log line shows which of the two refused someone.

**Cost:** on Vercel, changing the list needs a redeploy.

## 5. A transaction-level lock for joining the household

**Problem:** if both people first open the app at once, each could see no household and create one.

**Chosen:** `pg_advisory_xact_lock` inside a transaction, then look again once the lock is held. It is released at commit or rollback.

**Rejected:** a session-level lock. Neon's pooler can give each transaction a different connection, so a session lock could be left held on a connection we no longer have. An in-memory lock fails too, because Vercel runs several instances.

**Testing:** in-process Postgres has one connection and can't show the race. `npm run test:neon` runs it over separate pooled connections, in a temporary database on the Neon dev branch.

## 6. The database enforces membership

`household_members` has the primary key `(household_id, user_id)`. Item tables will reference that pair for both owner and assignee, so Postgres rejects anyone from outside the household.

**Planned for Milestone 2:** a check constraint on tasks, `visibility = 'shared' OR assignee_id IS NULL OR assignee_id = owner_id`. A task assigned to the other person then can't be made private until it is unassigned, even if application code has a bug.

## 7. Previews can never reach production data

**Chosen:** compare the Neon endpoint in the connection string with the one in `PRODUCTION_DATABASE_HOST`. Only Vercel's production deployment may use that endpoint, and it may use no other. We compare endpoint IDs rather than whole hostnames because Neon gives each database several hostnames. The app and the migration script both check. On Vercel, a missing value stops the app.

**Rejected:** relying only on Vercel's per-environment variables, where one wrong paste would go unnoticed. A label such as `DATABASE_ENV=dev` can be wrong in the same way.

**Cost:** Google sign-in doesn't work on preview links, because each address must be registered with Google.

## 8. Standard Postgres driver, pooled for the app and direct for migrations

**Chosen:** `pg`, which Neon recommends on Vercel, because warm functions can reuse connections.

**Rejected:** Neon's HTTP driver, which can't run the interactive transaction that joining needs.

## 9. No Next.js page caching

**Chosen:** Cache Components, on by default in new projects, is off. Every page depends on who is signed in.

**Cost:** pages render on each request, which is fine for two people.

## 10. In-process Postgres (PGlite) for tests

**Chosen:** each test gets a fresh real Postgres with the real migrations, with no Docker. Sign-in tests run the real routes and fake only Google's token endpoint.

**Rejected:** mocking the database, which would test our assumptions rather than our SQL and constraints.

**Cost:** one connection only, hence the separate Neon test in decision 5.

## 11. GitHub runs the checks, without any secrets

**Chosen:** every pull request and every merge to `main` runs the unit and permission tests, type checks, lint and build. The workflow has no database, Google or auth secrets, and its token can only read the code.

**Rejected:** running the Neon test there too. It would mean storing a database password on GitHub to test code that rarely changes. Run `npm run test:neon` by hand after changing how people join a household.

**Cost:** a failed check is a warning, not a barrier. GitHub's free plan can't block merging on a private repo, and Vercel deploys `main` without waiting for the checks. Look for the green tick before merging.

## Known issues

- `npm audit` reports a moderate esbuild advisory through `drizzle-kit`. It concerns esbuild's development server, which `drizzle-kit` doesn't run, and the tool isn't part of the deployed app.

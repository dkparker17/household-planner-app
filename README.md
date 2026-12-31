# Household Planner

A calm planner for a two-person household. See [SPEC.md](SPEC.md) for what it does and [DECISIONS.md](DECISIONS.md) for why it is built this way.

## Local setup

You need Node 24, a Neon project and a Google OAuth client.

1. **Neon:** create a project whose default branch is `production`, then a `dev` branch from it. **Reset the role's password on `dev`**, because a new branch starts with the same password as its parent.
2. **Google Cloud:** create an OAuth client of type "Web application" with the redirect URI `http://localhost:3000/api/auth/callback/google`.
3. Run `npm install`.
4. Run `cp .env.example .env.local` and fill it in:
   - `DATABASE_URL`: the dev branch's **pooled** connection string (its host contains `-pooler`)
   - `DATABASE_URL_UNPOOLED`: the dev branch's **direct** connection string
   - `BETTER_AUTH_URL`: `http://localhost:3000`
   - `PRODUCTION_DATABASE_HOST`: the host of the **production** branch, with no password or path
5. Run `npm run db:migrate`, then `npm run db:limited-role`. The second makes the app sign in as `planner_app`, which has to obey the database's own permission rules. It replaces `DATABASE_URL` in `.env.local` without showing the new password. `DATABASE_URL_UNPOOLED` stays the owner, for migrations and tests.
6. Run `npm run dev`.

`.env.local` is ignored by Git. Never commit it.

## Commands

| Command | What it does |
|---|---|
| `npm test` | Unit and permission tests; needs no setup |
| `npm run test:neon` | Tests of simultaneous sign-ins, task changes and chat messages on the Neon dev branch |
| `npm run demo` | Runs the public demo on `http://localhost:3001`, in its own database on the dev branch. Stop `npm run dev` first |
| `npm run typecheck`, `npm run lint` | Static checks |
| `npm run db:generate` | Creates a migration after a schema change |
| `npm run db:migrate` | Applies migrations |
| `npm run db:limited-role` | Signs the app in to the dev database as the limited role, with a new password |
| `npm run db:limited-role production` | Does the same for production, and copies the connection string for Vercel (macOS) |

GitHub runs the tests, type checks, lint and build on every pull request. It can't block a merge on the free plan, so check for the green tick first.

## Vercel environments

| Variable | Production | Preview |
|---|---|---|
| `DATABASE_URL` | `production` branch, pooled, as `planner_app` | **`dev` branch**, pooled, as `planner_app` |
| `DATABASE_URL_UNPOOLED` | `production` branch, direct, as the owner | **`dev` branch**, direct, as the owner |
| `PRODUCTION_DATABASE_HOST` | `production` branch host | `production` branch host |
| `BETTER_AUTH_SECRET` | Its own value | A different value |
| `BETTER_AUTH_URL` | The live address | `http://localhost:3000` |
| `ANTHROPIC_API_KEY` | Optional: turns chat on | Leave out, so previews can't spend money |
| `CHAT_MODEL` | Optional: `claude-opus-5-6` if left out | Leave out |

The build stops if a preview points at the production database. Google sign-in works locally and on the live site, not on preview links.

## Deploying

- **Merging to `main` deploys the live site** and applies any new migrations to the production database. Pushing another branch creates a preview, which applies them to `dev`.
- The live site's log says which database role it uses: `[db] signing in as planner_app`. If that is the owner, the database's own permission rules don't apply.
- Changing an environment variable, including `ALLOWED_EMAILS`, needs a redeploy.
- Google needs both redirect addresses on the same client: the localhost one and `https://<live address>/api/auth/callback/google`. Changes there can take from minutes to a few hours, and cause `redirect_uri_mismatch` until they apply.

## Checking that strangers are refused

Google can block an account before our code sees it, which would make this test meaningless. So:

1. In Google Cloud, either publish the app or add the third account as a test user.
2. Sign in with the third account.
3. It passes only if you land on our page saying the account "isn't on this household's list" **and** the server log shows `[auth] sign-in refused by allowlist`. A Google "Access blocked" page doesn't count.

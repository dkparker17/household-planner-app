# Household Planner

A calm planner for two people who share a home: tasks, events, notes and dashboards, each one either shared or private. You can also ask Claude to plan things for you, and it can never see or do more than you can.

**[Try the demo](https://household-planner-demo-blush.vercel.app)** with a made-up household. No sign-up, and it is deleted after 24 hours. The demo has no chat, so the pictures below show it.

![The Today screen beside the chat, where a drafted dashboard waits for approval](docs/images/today-and-chat.jpg)

| A dashboard mixes text with live lists | The calendar shows events and tasks |
|---|---|
| ![A dashboard for repainting the kitchen](docs/images/dashboard.jpg) | ![The calendar for January](docs/images/calendar.jpg) |

The people and plans in the pictures are made up, and Claude's replies are scripted by a test server.

## What it does

- **Tasks and events** that can repeat, belong to one person or both, and carry tags.
- **Notes and dashboards** with a rich editor. A dashboard can hold live lists, a calendar and other dashboards.
- **Links** between any two items.
- **Chat with Claude** that adds, changes and plans. Small changes happen at once and can be undone. Deleting, sharing something private, changing more than 5 items, and whole dashboards wait for you to press a button.
- **An activity list** of who changed what.
- **Works on phones**, can be installed, and has light and dark themes.

[SPEC.md](SPEC.md) says what it should do. [DECISIONS.md](DECISIONS.md) says why it is built this way, with what was rejected and what each choice costs.

## How it fits together

```mermaid
flowchart TB
  browser["Browser<br/>React"]

  subgraph app["Next.js on Vercel"]
    direction TB
    routes["Pages and API routes"]
    chat["Chat<br/>runs Claude's tools"]
    data["Data layer: src/server/data<br/>finds out who is asking, and filters every query"]
    routes --> data
    routes --> chat
    chat --> data
  end

  subgraph neon["Postgres on Neon"]
    rules["Row-level security<br/>checks the same rule again"]
    tables[("Tables")]
    rules --> tables
  end

  google["Google sign-in"]
  claude["Claude API"]

  browser --> routes
  routes <--> google
  chat <--> claude
  data -->|"as planner_app, a limited role"| rules
```

- **One way in.** Screens and Claude's tools use the same functions in `src/server/data`. A lint rule stops UI code importing the database.
- **Claude never touches the database.** It asks for a tool, such as `create_task`. The app checks the request and runs it as the signed-in person.
- **The demo is separate.** It runs the same code in its own Vercel project, with its own database and no Google sign-in or Claude key.

## Who can see what

A household has two members. Every task, event, note and dashboard has an **owner** and is either **shared** or **private**.

| | The owner | The other member | Anyone else |
|---|---|---|---|
| See and edit a shared item | Yes | Yes | No |
| Make a shared item private | Yes | No | No |
| See, edit or share a private item | Yes | No | No |
| Reach a private item through Claude | Yes | No | No |

Here is the same list, at the same moment, for both people. Each has a private task that the other can't see, and nothing hints that it exists.

| Signed in as Alex | Signed in as Sam |
|---|---|
| ![Alex's list, with a private task to order Sam's birthday cake](docs/images/today-as-alex.jpg) | ![Sam's list, with a private task for an easy run](docs/images/today-as-sam.jpg) |

Some rules follow from this:

- **Giving a task to the other person, or to both, means it must be shared.** The database refuses anything else.
- **Tags, links and dashboards never give access.** If you can't see an item, you get no title, count or empty space for it. Tag names themselves are visible to both people.
- **A shared item can't be inside a private dashboard.** A private item can be inside a shared one, and only its owner sees it there.
- **What happened while an item was private stays private** in the activity list, even if the item is shared later.
- **Chat is personal.** Neither person can read the other's conversation.

### How the rule is enforced

Suppose Sam's browser asks for Alex's private task, using its exact ID.

1. **Who is asking?** The server works that out from the session cookie. A user ID sent by the browser or by Claude is never used. The email must also still be on the household's list, which is checked on every request.
2. **The app's filter.** Every query includes the same condition, from [`access.ts`](src/server/data/access.ts): it is your household, and the item is shared or yours. Alex's task doesn't match, so Sam gets the same answer as for a task that doesn't exist.
3. **The database's own rule.** The app signs in to Postgres as `planner_app`, a role that has to obey [row-level security](drizzle/0020_row_security.sql). Before each piece of work, the app tells Postgres who is asking. If a query ever forgot step 2, Postgres would still leave the row out. If nobody is named, the tables look empty.

```sql
household_id = viewer_household() AND (visibility = 'shared' OR owner_id = viewer_id())
```

Claude goes through the same three steps. It has no tool for running SQL, so wording a request cleverly gives it nothing more than the person has. Approvals are enforced by the server too: typing "yes" doesn't count, only the button does.

### How we know it works

With two barriers, each can hide a mistake in the other. So the data layer's tests run twice: once with both barriers, and once as the database's owner, where only the app's filter counts. As an experiment, the app's filter was removed. Every test still passed with the database's rule on, and 187 failed without it. Other tests run queries with no filter at all, to check the database's rule by itself.

### What it doesn't protect against

- **Someone who controls the server.** The server tells Postgres who is asking, so the database's rule guards against our mistakes, not against a break-in.
- **Whoever runs it.** The owner of the database can read everything. Items aren't encrypted from them.
- **What you send to chat.** Messages, and the items needed to answer them, go to Anthropic's API.
- **A few tables rely on the app alone:** users, sessions, memberships and profile photos. Sign-in has to read them before it knows who is asking.

More detail: decisions [1](DECISIONS.md#1-one-server-side-access-layer-enforces-permissions), [133](DECISIONS.md#133-postgres-checks-the-permission-rule-as-well) and [134](DECISIONS.md#134-each-barrier-is-tested-without-the-other).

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
| `npm run demo:setup` | Prepares the online demo's own database, and copies the settings for its Vercel project (macOS) |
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

## The public demo

The demo is a second Vercel project with the same code, its own Neon project, and `DEMO_MODE=on`. It has no Google sign-in, chat or photos. Visitors get a made-up household that ends after 24 hours.

To put it online:

1. Make a new Neon project for it. Never use a branch of the household's project.
2. Run `npm run demo:setup` and paste that project's connection string, with connection pooling off. It applies the migrations, makes the app's login and copies five settings.
3. Make a second Vercel project from this repository, paste the settings into its environment variables for **Production** only, and deploy.
4. In its **Settings → Build and Deployment**, set **Ignored Build Step** to build only production. Otherwise every pull request also builds the demo, and fails for lack of a database.
5. In its Firewall, add a rule that limits how many requests one address can make.

| Limit | Amount |
|---|---|
| Demos at once, which is also the most in a day | 50 |
| Demos from one network in a day | 5 |
| New demos in ten minutes | 10 |
| Changes in one demo | 500 |
| Tags in one demo | 40 |
| Size of one change | 100,000 characters |
| Size of the database | No new demos or changes above 500 MB |

- **Both projects share one Vercel allowance.** If the demo is ever flooded, pause the demo project in its settings. The household planner keeps running.
- **Merging to `main` deploys both** and applies migrations to both databases.

## Checking that strangers are refused

Google can block an account before our code sees it, which would make this test meaningless. So:

1. In Google Cloud, either publish the app or add the third account as a test user.
2. Sign in with the third account.
3. It passes only if you land on our page saying the account "isn't on this household's list" **and** the server log shows `[auth] sign-in refused by allowlist`. A Google "Access blocked" page doesn't count.

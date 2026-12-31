# Decisions

Each entry says what was chosen, what was rejected, why, and what it costs us.

## 1. One server-side access layer enforces permissions

**Chosen:** all data goes through `src/server/data`. Each function works out who is asking from the session, then puts the permission filter inside the SQL query. A lint rule stops UI code importing the database.

**Rejected:** checks in each page or action (easy to forget one), and checks in `proxy.ts` only (Next.js advises against using it as the only defence).

**Why:** the UI and, later, Claude's tools use the same functions, so Claude can't have wider access than the person using it. IDs from the browser or the model are never used to decide who is asking.

**Cost:** every query must be written with the filter. Tests are what prove it.

## 2. No Postgres row-level security yet

**Status: replaced by decision 133 on 2026-12-30.** Kept to show what was chosen first, and why.

**Chosen:** access rules live in the application, backed by tests.

**Rejected for now:** row-level security (RLS), where Postgres itself filters rows.

**Why:** RLS needs a separate database role that can't bypass it, and the user's ID set inside a transaction for every query. With two users and one access layer, that is a lot of machinery that can itself be misconfigured.

**Cost:** there is no second barrier. A query that forgets its filter could leak private items.

**What to ask before Milestone 7:** has the number of queries grown past what we can review? Has any test caught a missing filter? The demo has its own database, so it can't expose household data, but it will have strangers using it.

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

**Since Milestone 2:** tasks have a check constraint, `visibility = 'shared' OR assignee_id IS NULL OR assignee_id = owner_id`. A task assigned to the other person then can't be made private until it is unassigned, even if application code has a bug.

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

**Rejected:** running the Neon test there too. It would mean storing a database password on GitHub to test code that rarely changes. Run `npm run test:neon` by hand after changing how people join a household or how tasks are saved.

**Cost:** a failed check is a warning, not a barrier. GitHub's free plan can't block merging on a private repo, and Vercel deploys `main` without waiting for the checks. Look for the green tick before merging.

## 12. A version number protects edits, but not completing

**Chosen:** each task has a `version` that goes up with every change. An edit, visibility change or undo must name the version the person was looking at. If it's out of date, the server refuses and returns the latest task, so the screen can show it beside their unsaved text.

**Completing and deleting skip the check.** Ticking a task means "this is done", whatever its title now says, so another person's edit shouldn't make it fail. They still go through the access rules.

**Rejected:** last write wins, which silently loses someone's text. Comparing `updated_at`, because JavaScript keeps milliseconds and Postgres keeps microseconds, so equal times can look different. Locking a task while someone edits it, because a closed laptop would leave it locked.

**Cost:** completing also raises the version, so someone in the middle of an edit sees a conflict and has to reapply it. That is deliberate: they should know the task was finished.

## 13. Lock the task, check, then change it

**Chosen:** each change locks the task's row in a transaction, using the access filter in the same query, then checks the rules and saves. If the owner makes a task private while the other person is changing it, one waits for the other. The one that waited is checked again against the new state, and gets "not found" if they can no longer see it.

**Why "not found":** it's the same answer as for a task that never existed, so nobody learns that a private task is there.

**Backup:** the constraints in decision 6 still apply if this code has a bug.

## 14. Polling rather than live updates

**Chosen:** TanStack Query checks every 5 seconds while the app is on screen, pauses after 5 minutes without activity, and refetches immediately on resuming.

**Rejected:** WebSockets or a realtime service, which add another service, and another place to enforce privacy, to save a few seconds for two people. Hand-written polling, which means rebuilding focus handling and rollback.

**Why pause:** Neon sleeps after 5 minutes without queries. An open tab would otherwise keep it running all day.

## 15. Migrations run before the new code goes live

**Chosen:** Vercel's build applies migrations, then builds the app, and only then switches visitors to it. If a migration or build fails, the old version stays live.

**The rule this creates:** every migration must work with the version already running, because that version keeps serving while the build finishes. Adding a table or an optional column is fine. Removing or renaming something takes two releases: first stop using it, then remove it.

**Rejected:** migrating after the switch, when new code could look for a table that doesn't exist yet.

**Cost:** if the build fails after the migration, the database is ahead of the code. The rule above is what makes that harmless.

## 16. Task notes are a Markdown page

**Status:** replaced by decision 60, except that lists still leave the page out.

**Chosen:** the existing `notes` column holds up to 100,000 characters of Markdown, saved exactly as written. Titles are still trimmed, but notes aren't, because spaces and line breaks can mean something in Markdown.

**Lists leave the page out.** They say only whether a task has notes. The page is loaded when the task is opened, so checking for changes every 5 seconds doesn't resend long documents.

**Rejected:** a separate pages table. It would need its own copy of the access rules, for no gain yet.

**Cost:** fields and page share one version. If one person changes the due date while the other is writing, the writer sees a conflict and reapplies their text.

## 17. Four item types, each with its own table

**Chosen:** tasks, events, notes and dashboards stay separate. Any item can link to any other. Link and tag tables will use a real foreign key for each type, including the household, so Postgres refuses a link to something missing or in another household. `tasks` is already unique on household and ID together to allow that.

**Rejected:** one table for every item, because rules such as "assigned to the other person means shared" become harder to express. A link table holding only a type name and an ID, because Postgres can't check that the item exists. Merging notes and dashboards into one type, because they are used differently.

**Cost:** each new type adds columns to the link table, and its own small table for tags (see decision 22).

## 18. API routes, not server actions, for tasks

**Chosen:** the browser reads and changes tasks through small routes under `/api/tasks`. Each route only calls the access layer, which finds the viewer from the session. Refusals come back as data, so the screen can explain them without losing what was typed.

**Rejected:** Next.js server actions. They run one at a time in each browser, so ticking three tasks would queue. Their IDs also change between deployments, so a tab left open for days could fail to save.

**Cost:** routes are public web addresses and don't get the checks Next.js adds to server actions. Each one refuses requests from other websites, on top of the session cookie already being withheld from them, and every access function validates its own input.

## 19. Only completing shows before the server confirms

**Chosen:** ticking a task shows at once and rolls back if the save fails. Adding, editing and deleting wait for the server. Polling stops while anything is saving, so an older answer can't undo what was just done.

**Rejected:** showing everything at once. An edit can be refused because of a conflict, so the screen would first claim it had saved.

**Cost:** adding or editing takes a moment to appear.

## 20. The browser decides what "today" means

**Chosen:** the server sends every open task plus two days of finished ones. The device sorts them into sections by its own date.

**Rejected:** sorting on the server, which doesn't know the device's time zone. Storing a time zone per person, which is wrong when they travel.

**Cost:** the list appears just after the page loads instead of with it.

## 21. One place for the look of the app

**Chosen:** colors, corner radius, spacing and panel styles are variables in `globals.css`. Tailwind's own colors, radii and shadows are switched off, so a one-off value has no effect.

**Cost:** a new color has to be named before it can be used. That is the point.

## 22. A small table connects tags to each item type

**Chosen:** `task_tags` pairs a task with a tag. Both of its foreign keys include the household, so Postgres refuses to connect a task to another household's tag. Events, notes and dashboards will each get a table like it.

**Rejected:** one table for every type, with a mostly empty column for each. It allows rows that point at nothing, or at two things, unless more rules are added. Storing tag names in a list on the task, because renaming a tag would mean changing every task.

**Cost:** one more table for each item type.

## 23. Changing a task's tags is an edit; changing a tag is not

**Chosen:** a task's tags are saved as a whole set, with the same version check as its title. Renaming, recoloring or deleting a tag doesn't change the version of any task, so it never causes someone an edit conflict.

**Deleting a tag is permanent** and takes it off everything, so the app asks first. It never says how many tasks use the tag, because that would reveal the other person's private ones.

**Cost:** if both people rename the same tag at once, the later name wins. There's no undo for deleting a tag.

## 24. The activity log is written with the change itself

**Chosen:** every change to a task, from the screen or from Claude, adds a row to `activity_log` in the same transaction. Both are saved or neither is. All task changes already pass through one save function, so the log is written there and no caller can forget it.

**Who sees an entry:** if the task was private before or after the change, only its owner. Otherwise both people, for as long as they can both still see the task. The visibility is stored with the entry, because the task's own visibility can change later.

**Rejected:** database triggers, which don't know whether Claude or a person made the change. Writing the log after the change, which can miss entries if the server stops in between.

**Cost:** an edit to a long page stores the old and new text again. Nothing trims the log yet.

## 25. One undo for everything a message changed

**Chosen:** changes made from one chat message share a batch ID. Undo restores each item to how it was before the message, in one transaction. An item is skipped if anything else has changed it since, using the version numbers from decision 12. Only the person who sent the message can undo it, and pressing twice is harmless.

**Rejected:** all or nothing, because one edited task would block undoing the rest. Restoring regardless, because it would erase the other person's work.

**Cost:** a tag deleted since then can't be put back. The rest of the task is still restored.

## 26. We run the chat loop ourselves

**Status:** live. Tested with a fake Claude, then with the real one on made-up tasks.

**Chosen:** our server calls the Claude API and runs each tool as the signed-in person, through the access layer from decision 1. Tools never accept a user or household ID.

**Rejected:** Anthropic's hosted agents, which keep conversation history on their side and add a beta dependency. A raw SQL tool, which would bypass every permission check.

**Cost:** we write and test the loop, its limits and its error handling.

## 27. The server holds risky chat actions until a button is pressed

**Status:** live. Tested with a fake Claude, then with the real one on made-up tasks.

**Chosen:** deleting, changing more than 5 items from one message, and making a private item shared are held by the server. Text in a shared task could try to trick Claude, so instructions in the prompt aren't enough.

**Rejected:** asking Claude to check first, because a model can be talked out of it. Accepting a typed "yes", because the server would have to trust Claude's reading of it.

**Cost:** Claude works in steps, so up to 5 changes may be saved before the rest are held. Undo covers those.

## 28. Start with Claude Opus 5.6

**Status:** live. Tested with a fake Claude, then with the real one on made-up tasks.

**Chosen:** the strongest of the three models we compared, because mistakes change real tasks. Privacy and confirmations don't depend on the model.

**Rejected for now:** Sonnet 5.6, at about half the price, and Haiku 5.5, which is far cheaper and probably fine for simple requests.

**Cost:** an estimated $17 a month at 10 messages a day, not yet measured. The model is one setting, so this is easy to revisit.

## 29. A chat message is saved before Claude is asked

**Chosen:** the browser picks the message's ID and the server saves the message first. The same ID is then the batch ID for every change it causes. Sending it again after a lost connection is recognized and can't add a task twice. Each person can have one message being answered at a time, checked under a lock together with the daily limit. If the phone disconnects, the server still finishes and saves the answer.

**Rejected:** saving only finished answers, because a crash would leave changes with no message to undo them from. Resuming an answer after a crash, which is a lot of machinery for a rare case.

**Cost:** a message cut off by a crash blocks the next one for 5 minutes, then shows as interrupted. Anything it had saved can still be undone.

## 30. Claude has to look before it changes anything

**Chosen:** the server remembers which version of each task Claude has read while answering the current message. Changing a task it hasn't read is refused. So is replacing notes it hasn't opened, or editing a task that changed since it was read. Held changes keep that version too, so approving can't overwrite a newer edit. Completing and deleting don't need the latest version, as on screen (decision 12).

**Rejected:** letting Claude send the version number, because the server would have to trust it. Remembering tasks between messages, because they may be out of date.

**Cost:** one extra step, usually a list, before most changes.

## 31. Tests use a fake Claude

**Chosen:** tests script what Claude does, including things it should never do, and check that the server's rules hold. A second set runs the official SDK against a pretend API on the same machine. Neither needs a key or costs anything.

**Rejected:** testing against the real Claude on every pull request, which costs money, needs a secret in GitHub and gives different answers each time.

**Cost:** these tests say nothing about how well Claude understands requests, or whether the real API accepts ours. That needs a small paid check before chat goes live.

## 32. One chat panel, kept open in the layout

**Chosen:** the panel is part of the layout around every screen: docked on a computer, and shown in place of the main column on a phone's Chat tab. There is only ever one, so a draft or an answer in progress survives moving between tabs. The activity list is a second view in the same panel.

**Rejected:** a separate chat page for phones, which would lose the draft on every tab change and mean keeping two copies in step.

**Cost:** the panel loads the chat history once on every screen, even if nobody opens it.

## 33. The chat shows what was saved, not what was said

**Chosen:** Claude's words appear as they arrive, but the cards come from the activity log and the held changes. An approval card spells out every new value, and its button says what it does, such as "Delete 2 tasks". When an answer ends, the saved version replaces what was streamed. If the connection drops, the panel asks the server what happened. A resent message keeps its ID, so it can't run twice.

**Rejected:** cards made from Claude's reply, which could claim something that didn't happen. Showing Claude's formatting, because plain text can't hide a link or an image.

**Cost:** lists in a reply look plain.

## 34. A small paid test before turning chat on

**Chosen:** one run of 13 checks against the real Claude, with made-up people and a temporary database. All 13 passed on 2026-12-29, for about $0.15, or roughly 1 cent a message. The planner has its own Claude workspace, so its spending can be limited and seen apart from other projects. The live site has its own key, set for Production only.

**Rejected:** turning chat on after only the fake Claude, which can't show whether the real one understands a request. One key for everything, because then a leaked test key would mean replacing the live one too.

**Cost:** each check ran once, so this is a good sign and not a guarantee. The privacy and approval rules don't depend on it, because the server enforces them. Prepaid credit is shared with other projects on the account, and chat stops if it runs out.

## 35. Motion without an animation library

**Chosen:** plain CSS and the browser's own animation tools, with every duration, distance and easing set as a variable in `globals.css`. Each animation explains a change: the highlight slides between options, a view comes in from its tab's side, a task grows into its dialog, and a finished task shows its tick before folding away. Reduced motion sets the distances to zero, so new animations that use the variables follow it too.

**Rejected:** an animation library, which every page would have to load for effects this small. The browser's View Transitions, which freeze the page while they run and would sit awkwardly over open dialogs.

**Cost:** closing a dialog animates a copy of it that can't be clicked, because the real one has already gone. A finished task stays in its section for just under a second, although it is saved at once.

## 36. Hold to delete only when there is no undo

**Chosen:** deleting a tag needs a press and hold, because it can't be undone. The keyboard and screen readers confirm with one press, since they have already passed the question beside it. Deleting a task stays a single press with Undo.

**Changed on 2026-12-30:** it used to delete by itself once the button was full, and the bar drained at that moment, which looked as if nothing had happened. Now it stays full until the person lets go, and that deletes. Sliding off the button still cancels, so there is a way out until the last moment.

**Changed again on 2026-12-30:** notes and dashboards are held too, although they have an Undo. See decision 126.

**Rejected:** holding for every delete, which slows down something that is easy to reverse.

**Cost:** two ways of deleting to learn.

After letting go of a full button, nothing on it moves. No other button has a bar any more either. They used to show one while they waited for the server, but most answers are so quick that it only flickered part of the way, and it looked like a hold to delete. Now a waiting button stays still and fades after half a second. The cost is that a slow save looks less busy than before.

## 37. One copy of the safety code for every item type

**Chosen:** finding an item the viewer may use, locking it, checking its version, saving, logging and undoing live in `items.ts`. Each item type supplies its table, its own fields and its own rules. The move came first, as its own pull request with no behavior change, so the existing tests could prove nothing broke.

**Rejected:** copying the task code for events. A fix to one copy could miss the other, and these are the rules that keep private items private. Moving it together with adding events, because a failing test could then have either cause.

**Cost:** the shared code can't know each table's exact columns, so TypeScript checks less inside that one file. Each type's own file is still fully checked.

## 38. An event has one person column

**Status:** built on the server, on screen and in Claude's tools.

**Chosen:** a column on the event names who it is for, and empty means both. The database refuses a private event unless it is for its owner. Screens and Claude's tools say "both" in words, and a missing value is refused rather than taken to mean both.

**Rejected:** a separate `event_people` table. A constraint can't look at another table, so the rule "for the other person, or both, means shared" would need a trigger.

**Cost:** a third household member would need a migration. In SQL, a check whose result is empty counts as passed, so the constraint has to handle "both" explicitly and needs its own test.

## 39. Timed events keep an exact moment and a time zone

**Status:** built.

**Editing from another time zone:** the form shows the times where you are now. Saving turns them back into the clock of the zone the event was planned in, so the event keeps that zone.

**Chosen:** a timed event stores its exact start and end plus the time zone it was planned in. Everyone sees it in the zone their device is in now, with the original zone labelled when it differs. All-day events are plain dates and never move. Postgres turns a clock time into the exact moment, because it knows the daylight saving rules. A time the clocks skip moves forward by the skipped hour.

**Rejected:** always showing the original zone, because a call planned at home would then show the wrong hour for someone who is away. Storing only the exact moment, which loses what "2 PM" meant.

**Cost:** an event near midnight can appear on a different day while travelling. That is correct, and the label explains it. Countries sometimes change their rules, so a device with an outdated copy can show the wrong hour in those places. On 2026-12-29 Neon and a slightly older Node disagreed for 7 of 417 zones, such as Vancouver and Casablanca. All other zones matched.

## 40. Links name each end's type and ID, and Postgres still checks them

**Status:** built.

**Chosen:** a link stores the type and ID of both ends. Postgres works out a hidden column for each type from those, and each has a real foreign key that includes the household. The two ends are kept in a fixed order, so one rule stops duplicates in either direction and links to itself.

**Adding a type** adds two columns and widens one rule. Existing links and the code that reads them stay as they are.

**Rejected:** a table for each pair of types, which would mean ten tables for four types. Only a type and an ID, because Postgres couldn't check that the item exists.

**Cost:** two mostly empty columns for each item type.

## 41. Claude can create a missing tag, after a button press

**Status:** built.

**Chosen:** if a requested tag doesn't exist, Claude offers to create it. The server holds that until the button is pressed, like the changes in decision 27.

**How it works:** the task or event is saved right away, and only the tag waits. Pressing the button creates the tag and adds it to the item in one transaction, so if the item is gone, no stray tag is left. It adds to the tags the item has at that moment, so it can't overwrite an edit made while it waited. If the other person made the same tag meanwhile, that one is used.

**Rejected:** creating it straight away, because a misheard word would add a tag to the household's shared list. Always refusing, which leaves the person to make the tag and ask again.

**Cost:** one more press the first time a tag is used. Undoing the message takes the tag off the item, but the tag stays in the household's list, because the other person may already be using it. Claude can only create a tag together with an item.

## 42. The device asks for days, and places events itself

**Chosen:** the calendar asks for a range of days, up to 100. The server returns every event that touches them, with a spare day on each side for timed ones, because it doesn't know the device's time zone. The device then puts each on the right day, as it does for tasks (decision 20).

**Rejected:** sending the device's time zone and filtering exactly on the server. The rule for "which day is this on" would then live in two places. Sending every event, which grows for ever.

**Cost:** the screen has to drop the few extra events it is sent.

## 43. A task can be for both people

**Chosen:** a task can be assigned to one person, both or nobody. A task for both shows both icons, appears in each person's Mine, and must be shared. It is still one task, so either person can finish it for both.

**Stored as its own yes-or-no column.** For events, an empty person means both (decision 38). For tasks, empty already means nobody in particular, and "nobody has picked this up" is worth telling apart from "we're both doing it". The database refuses a task that is for both and also for one person.

**Rejected:** a table of assignees, which can't enforce the sharing rule with a simple constraint. A separate tick for each person, which turns one task into two. Someone who needs that can add two tasks.

**Cost:** two columns describe one thing, so all changes go through one function that sets them together.

## 44. Our own month grid

**Chosen:** a month is rows of seven days. Each week places its items into lanes: the longest first, then by time, then tasks, each in the first lane that is free. Three lanes show, and "2 more" opens the whole day. The placing is a plain function with no screen in it, so tests cover it directly.

**Which layout you get** depends on the space the calendar has, not on the device. Both the month and the agenda are on the page, and CSS shows one.

**Rejected:** a calendar library, which brings its own styling and more to download. Choosing the layout in JavaScript, which would flash the wrong one first.

**Cost:** we handle overlaps ourselves. Each item is drawn twice, though only one copy can be seen or reached.

## 45. Tasks and events share one editor

**Chosen:** one component handles opening, saving, conflicts, unsaved text and deleting. Tasks and events only supply their own fields and words. This is decision 37 again, for the screen.

**Rejected:** copying the task editor. Conflict handling is where text gets lost, so a fix must never reach only one of two copies.

**Cost:** the shared component is more abstract to read than the task editor was.

## 46. The calendar asks for finished tasks separately

**Chosen:** open tasks come from the same list Today uses, so ticking one updates both screens. That list drops finished tasks after two days, so one calendar request brings the events and the older finished tasks for the days on screen.

**Rejected:** keeping every finished task in the main list, which would grow for ever and is fetched every few seconds.

**Cost:** a finished task can be in both places. The main list wins, because it already has any change made a moment ago.

## 47. Events that overlap share the width

**Chosen:** in the week view, events that touch each other, directly or through another event, form a group. Each takes the first column that is free, and every event in the group is equally wide. A test places hundreds of random days and checks that no two events cover each other. An event shorter than 30 minutes is drawn as 30, so its name fits, and counts as 30 when looking for overlaps.

**Above the hours:** all-day events, tasks without a time, and events of a day or longer. They use the same lanes as the month.

**Rejected:** stacking events on top of each other, which hides some of them. Letting an event grow into free space beside it, which is harder to follow for little gain with two people.

**Cost:** three events at once are narrow on a laptop. The full name shows when you point at one or open it.

## 48. Calendar filters run in the browser and are remembered there

**Chosen:** the server sends what you may see for the days on screen, and the browser hides what doesn't match. Changing a filter is instant and needs no request. The choice is saved on this device, so your phone and laptop can differ. If the tag is deleted or the person leaves, that part of the filter is ignored, so it can't keep hiding things.

**This is not a permission check.** The other person's private items never leave the server, whatever the filter says.

**The person rule** is the same function as Mine on Today, so the two screens can't disagree.

**Rejected:** filtering on the server, which would ask again for each choice. Saving the filter in the account, which would change your phone when you filter on your laptop.

**Cost:** a filter chosen last week still applies today. The chosen buttons stay highlighted, and an empty list says filters are the reason.

## 49. Changes made now and changes approved later share one function

**Chosen:** `applyChange` makes every change Claude asks for. It runs right away, or when the button is pressed, or as a rehearsal that is rolled back to learn whether a change would be allowed. Approved changes therefore follow the same rules as immediate ones, for tasks and events.

**Older approval cards** were saved before events existed and name only a task ID. They are converted when read, so chat history keeps working without a migration.

**Rejected:** separate code for events, where a fix to one could miss the other. A migration that rewrites saved cards, which is riskier than a few lines that read them.

**Cost:** the conversion has to stay for as long as those old messages do.

## 50. Claude gives event times on the person's own clock

**Chosen:** Claude reads and writes times such as "2027-01-14T14:00" in the time zone of the device that sent the message. The server turns them into exact moments. Moving an event keeps its length and the zone it was planned in. Claude names another zone only if the person does.

**Rejected:** asking Claude for exact moments, which makes it do time zone sums. That is where models slip, and a mistake looks like a normal time.

**Cost:** our own conversion has to agree with Postgres, including on days when the clocks change. A test compares the two.

## 51. The two largest event tools don't use strict mode

**Chosen:** strict mode makes the API hold Claude to a tool's exact format. The API refuses every message if those formats are too complex together, and optional fields add the most. `create_event` and `update_event` have the most, so they go without. The server checks every call against the same schema either way, and tells Claude what to fix.

**Rejected:** strict mode for every tool, because going over the limit would stop chat completely, and the tests' fake Claude can't show that. Fewer fields, which would take away things such as places or notes.

**Cost:** Claude may now and then send a badly formed event and have to try again. A test keeps the strict tools under 24 optional fields, the published limit for older models.

## 52. Links have their own history and never touch the items

**Chosen:** linking doesn't raise either item's version. Each link has its own version and its own entries in the activity log. An entry is private if either item is private.

**Why:** the version of a shared item is sent to both people. If Alex linked a shared task to a private event, the task's new version would tell Sam that something hidden had happened. It would also refuse an edit Sam had open.

**Unlinking keeps the row** and marks it removed. Undo then works as it does for items: a link that anyone changed since is left alone.

**Rejected:** a list of links saved with the item, like tags. It is simpler, but has both problems above.

**Cost:** undo has a second, smaller path for links.

## 53. Links save right away, not with the form

**Chosen:** adding or removing a link in the editor saves immediately, and an unlinked item can be linked again with Undo. Opening a linked item asks first if there are unsaved changes.

**Rejected:** saving links with the Save button. A link belongs to two items, so it could clash with an edit to either.

**Cost:** Cancel doesn't take a link back, so the form says that links save right away.

## 54. Claude's bulk links are refused, not held

**Chosen:** one message can change at most 5 items without a button press, and linked items count towards that. Links past the limit are refused, and Claude is told to offer the rest in the next message.

**Rejected:** a new kind of approval card. A page still open from before the update can't show a new kind of card, and crashed on one after the last update.

**Cost:** linking many items takes more than one message.

## 55. A page only approves what it can fully describe

**Chosen:** a page checks every field of an approval card against the ones it knows. If anything is unfamiliar, it shows "Reload to see this" with no approve button. TypeScript requires a new field to be added to that list, and the chat tests check that every real card passes. If something else fails, only that part of the page is replaced, with a Reload button.

**Why:** a page can stay open while a new version goes live. One crashed on a new kind of card. A worse case is a familiar card with a new detail: an old page would say "Delete Piano lesson" without saying that it means every date.

**Rejected:** checking only the kind of card, which misses that case. A version number on each card, because someone has to remember to raise it. Reloading automatically, which could lose something half written.

**Cost:** a new field means one more line. Pages opened before this fix still need one reload.

## 56. Save the repeat rule, not copies of the event

**Status:** built.

**Chosen:** a repeating event is one row with a rule. The server works out the dates for the days on screen, at most 100 days at a time. Each date is counted from the first one, so January 31 becomes February 28 and then March 31.

**Rejected:** saving a row for every date. It needs an artificial end, and changing all of them rewrites every row. Counting each date from the one before, which would never return to the 31st. Skipping months without the date, because a reminder could be missed.

**Cost:** one event can appear many times, so screens identify it by event and date.

**Nobody changes every date by accident.** Changing or deleting a repeating event is refused unless the request says "one" or "all". That covers old pages and Claude's tools too.

## 57. One changed date gets its own row

**Status:** built.

**Chosen:** changing or deleting "this one" saves a row tied to the event and its original date, holding only what changed. The database allows one per date, so two people can't create duplicates. If the day or pattern changes, those rows no longer line up, so they are reset after a warning that says how many.

**Always for all dates:** who can see the event. If one date could be private, the gap would show that something was hidden.

**The row belongs to its event.** Changing one date locks the event, raises its version and is logged as a change to it. So the existing rules for access, conflicts and undo apply without a second copy. The event and its dates are also read in one query, so a list can't catch a date changed just after the event was made private.

**The differences are stored as JSON.** A field that isn't there follows the event. With ordinary columns, an empty person could mean "both" or "not changed".

**Rejected:** a separate version for each date, which would let "all" and "this one" pass each other unnoticed. Splitting the event in two at each change, because "all" would then miss some. Keeping changed dates on their old days after the pattern changes, which leaves strays.

**Cost:** changing the pattern discards those single changes. If two people change different dates at the same moment, the second is asked to look again. Postgres can't check the people and tags inside the JSON, so the code does.

## 58. Ask which dates when saving, not when opening

**Status:** built.

**Chosen:** pressing a date opens that date. Save and Delete then ask "Only this one" or "All dates", in place of the buttons. By then the screen knows what changed, so it leaves out "Only this one" when the change can only be for every date. Editing anything withdraws the question.

**The server still decides.** The browser doesn't work out whether separate changes would be reset. It tries to save, and the server refuses with the number of dates until the person agrees.

**After changing all dates, the calendar is fetched again** before the form closes. Working out the dates in the browser too would show them sooner, but then two places could disagree.

**Highlights compare what is shown.** All dates of an event share one version, so comparing versions would highlight every date when only one changed.

**Rejected:** asking on opening, as some calendars do. It interrupts someone who only wants to look, and they don't know yet what they will change.

**Cost:** one more press for every change to a repeating event, and a short wait when changing all dates.

## 59. Claude has to say which dates, and the server fills in the card

**Status:** built. Tested with a fake Claude, then confirmed by a member with the real one on the live site.

**Chosen:** for a repeating event, Claude's tools need "one" or "all", and the date it was listed under. Leaving that out is refused with a message telling Claude to ask the person. The server remembers what Claude saw of each date, so a change to one date starts from that date's own time, tags and notes.

**The card comes from saved data.** It names the exact date, or says "All dates, including past ones" with the repeat rule. The button says "Delete this date" or "Delete all dates". It never uses Claude's wording. If the event becomes private before the press, its title and time disappear from the card.

**Resetting separate changes needs the button.** Moving all dates can discard ones changed on their own. On screen that is a warning. In chat the change waits on a card that says how many. If anyone changes the event before the press, it is refused, so the number on the card is always the number reset.

**Several single dates count one by one** toward the limit of five changes. Six dates of one event are six changes, and a card is shown.

**After changing all dates, Claude has to look again** before another change in the same message, because their days and times may be different.

**Rejected:** a default of "one". It looks safe, but "cancel piano" would then quietly leave every other date. Letting Claude work out whether anything is reset, which would trust the model with a safety rule.

**Cost:** an extra question when the words are unclear, and sometimes an extra lookup. The tools for opening and deleting an event no longer use the API's strict format check, because it limits how complex all the tools can be together. The server checks every call itself, as before.

## 60. Pages are stored as the editor's blocks, not Markdown

**Status:** in use for tasks and events. This replaces decision 16.

**Chosen:** each page is saved as BlockNote's own JSON blocks, with a format version. Every paragraph, heading and list item is a block with its own ID. Markdown is only for exporting, and for Claude to draft new content.

**Why not Markdown:** none of the three editors tested that show formatting gave back exactly the Markdown they opened. Over 15 sample pages each rewrote something, and two of them lost or broke content. Blocks reopened identically every time. IDs also let Claude change one block without touching the rest.

**BlockNote over Tiptap:** both passed the same tests, and a test page let each be tried on an iPhone before choosing. BlockNote's list items are separate blocks, which suits edits by ID. Tiptap puts them inside lists. BlockNote's paid or GPL "xl" packages aren't used.

**Cost:** the format belongs to one library, which hasn't reached version 1. The format version, our own list of allowed blocks and the export are the way out. BlockNote with its own menus added about 290 KB to the first page opened, against 160 KB for Tiptap. Without them it is about 200 KB (decision 65). Short paragraphs take about 8 times the space of their text.

## 61. Our own rules decide what a page may contain

**Chosen:** the server checks every block, property and link against a list we wrote, not the editor's. BlockNote accepted a `javascript:` link and crashed on a block it didn't know, so it can't be the check. IDs must be unique, because Claude's edits depend on them.

**One function returns the blocks, version and plain text together,** so they are always saved by the same statement. Postgres also refuses a row that has only some of them.

**Limits are checked before the blocks are,** without recursion, so a page nested thousands deep is refused instead of crashing the server.

**A new kind of block needs a new format version.** A browser tab left open during an update can then say "Reload to see this", instead of crashing on a block it doesn't know.

## 62. Our own Markdown converter

**Chosen:** a small converter on top of `mdast`, a standard Markdown parser. Anything it has no block for, such as images, footnotes and HTML, stays as readable text. It never refuses: text too long or too deeply nested to convert becomes one plain paragraph, so nothing in an existing note is lost.

**Rejected:** BlockNote's server converter. It adds `window` and `document` to the whole server process, and the Claude SDK then refuses to start because it thinks it is in a browser.

**Cost:** we keep the two in step ourselves. A test opens every converted sample in BlockNote's own schema and expects it back unchanged.

## 63. Old notes are converted when read, and saved as blocks later

**Chosen:** an old note opens as blocks straight away, converted from its text in memory. After the deploy, the first time each person opens the app, the server saves blocks for everything that person may see. Private notes are converted only for their owner.

**Block IDs from a conversion are numbered,** not random. The same text gives the same page every time, so a block can be edited by ID before the page has been saved.

**Nothing written is touched.** The original text stays in its own column and can be opened with "Show original". Versions and change times stay the same, because nobody changed anything. Each save checks that the note is still unconverted, so it can't overwrite an edit made at the same moment.

**Rejected:** converting in a migration. It would need the converter in SQL, and one bad note could stop the deploy.

**Cost:** two ways to read a page until the original text is deleted. That needs its own migration, and approval.

## 64. Claude's edits are stored as edits

**Chosen:** Claude gets each block with a short name, such as `b3`, and answers with replace, insert or remove. The server turns short names back into real IDs, and only for the item they were shown for. Real IDs are 36 characters long, so this saves tokens and leaves less to copy wrongly.

**A change waiting for approval holds the edits, not the finished page.** Two approved changes to one page then both apply. Two finished pages would overwrite each other. The edits are applied while the item is locked, and the whole page is checked again.

**All or nothing.** If one block is gone, none of the edits is made and Claude is told to look again.

**Cost:** Claude has to open an item before changing its notes, which is one more step.

## 65. The editor's core, with our own toolbar

**Chosen:** only `@blocknote/core`, without BlockNote's React package and menus. The toolbar uses the app's own buttons, with full-size touch targets. It is always one line: with a mouse the buttons are narrower so they all fit, and with touch the line slides sideways. It stays at the top of the dialog while the page scrolls. The editor is loaded only when an item is opened.

**`prosemirror-tables` is now listed directly,** at the version BlockNote already installs, for adding and removing table rows and columns.

**Tab indents only in lists and tables.** Elsewhere it moves on, so nobody using a keyboard gets stuck.

**Cost:** no drag handles and no "/" menu. We maintain the toolbar.

## 66. Opening a page is never a change

**Chosen:** the editor fills in small details when it opens a page, such as an empty last line. The form compares with the page as the editor first showed it, so only real edits count. Without this, just looking at an item could cause a conflict for the other person.

**Pasted content is cleaned in the browser** down to what the server allows, keeping the words. The server still checks everything itself.

## 67. Unsaved text stays on the device

**Chosen:** typed text is kept in the browser's `localStorage` until it is saved or discarded. It records the version it was typed on. If the item changed since, the person chooses, exactly as with any other conflict.

**One person at a time.** Drafts belong to whoever is signed in. They are deleted at sign-out and when someone else signs in, and another open tab can't put them back.

**Rejected:** saving drafts on the server, or saving as you type. Both would send half-finished private thoughts to the database, and the other person could see an unfinished shared page.

**Cost:** a draft doesn't follow the person to another device, and it isn't encrypted. A session that simply expires leaves drafts there until someone signs in.

## 68. A click outside closes an item, like Cancel

**Chosen:** a click beside an open task, event or day list does what Cancel does. If nothing changed it closes at once. If something did, it asks before discarding.

**It never answers that question.** Another click outside leaves "Discard your changes?" where it is, so a stray double click can't throw text away. The press has to start outside too, because selecting text can end there.

**Not for tags, or for adding from a day or a dashboard.** Their windows close without asking, so a stray click would lose what was typed.

**Changed on 2026-12-30:** the window behind the big + on a phone does close on a tap outside, and doesn't ask even if something was typed. Quick adds are a few words, and a question would slow down the most common action. The cost is that a stray tap loses those words.

## 69. A note is a fourth kind of item, on its own page

**Chosen:** notes use the same shared code as tasks and events for access, versions, conflicts, history and undo. Only the fields differ. Notes open as a full page with its own address, using the same form as the windows.

**Rejected:** a separate editor for notes, which would mean a second copy of the conflict and unsaved-text handling. A window, which is cramped for long writing and has no address to come back to.

**Details:**

- New notes are shared unless someone chooses private, like tasks and events. The button says which.
- Saving keeps the page open. Anything typed while it saves stays, and still counts as unsaved.
- The list loads the first 200 characters of each note, not the whole text. It marks notes with unsaved text on this device.
- A link to a task or event opens over the note, so nothing typed is lost. A link to another note leaves the page, so it asks first.
- The + button is hidden on an open note, where it would cover the text.

**Cost:** the shared form now has two layouts to test.

## 70. Links to notes add columns, not a new table

**Chosen:** the links table gets a generated note column for each side, with a real foreign key, as tasks and events already have. The database itself refuses a link to a note in another household.

**Rejected:** storing only a type and an ID, which leaves the database unable to check that the note exists.

**Cost:** each new kind of item needs a migration. Dashboards will need the same one.

## 71. Export is a Markdown file made on the server

**Chosen:** any task, event or note can be saved as an `.md` file: its title, its details, then its text. The server makes it from the saved item with the same access check as opening it. Unsaved changes have to be saved first, so the file never disagrees with the planner.

**Left out on purpose:** a shared item's file doesn't mention its links to private items. A file gets passed on, and a private title shouldn't travel with it. A private item's file lists all its links.

**Dates:** always with the year, and events in their own time zone, because a file is read later and elsewhere.

**Cost:** a file can't be imported back. Links are only titles there.

## 72. One search over notes, tasks and events

**Chosen:** `search_notes` looks for words in the titles and text of all three. People don't remember whether they wrote something in a note or inside a task. Every word has to be there, in any order. The database compares plain text, so parts of words work too. It returns up to 20 items, each with the part around the word, and Claude opens one to read the rest.

**Rejected:** Postgres full-text search, which needs a language, misses parts of words and codes, and is made for far more text than two people write. Searching by meaning, which needs a second AI service that would see every note. Giving Claude every note up front, which costs more with each note.

**Privacy:** the search uses the same access rule as every other query, so the other person's private items are never read.

**Cost:** it reads every item's text each time, which is fine for thousands of notes, not millions. It doesn't match synonyms, so Claude is told to try another word. It doesn't cover text written for only one date of a repeating event.

## 73. Notes follow the same chat rules as tasks and events

**Chosen:** notes go through the same code for approvals, undo and the limit of 5 changes. Deleting a note or sharing a private one waits for a button. Claude can rename or tag a note straight from a search, but has to open it before changing its text, and then changes single blocks.

**An open note follows the chat.** On a computer the chat sits beside the note. When Claude changes that note, the page shows it at once if nothing is unsaved. Otherwise the typed text stays, and saving shows both versions.

**The new tools go without the API's strict mode.** The API refuses every message if the strict formats are too complex together. The server checks each call either way.

**Cost:** five more tools to describe in every message, which are cached.

## 74. Items point at their dashboard, and the server decides who sees that

**Chosen:** a task, event or dashboard has one column naming the dashboard it is in. Deleting or hiding a dashboard doesn't touch what is in it. The server follows the pointer only as far as the viewer may see: a task in a deleted or hidden dashboard shows none, and a dashboard inside a deleted one counts as inside the next one up.

**Why:** undoing a deletion puts everything back exactly, except what was moved since. Nothing inside gets a new version, so nobody's open copy goes out of date. The other person's private items never have to be changed by someone who can't see them.

**Rejected:** rewriting every item when a dashboard is deleted, which needs a second pass to undo and would mean changing hidden items. A table pairing items with several dashboards, because the plan gives each item one home and tags cover the rest.

**Cost:** the raw column must never leave the server. It goes through one function, `homeOf`, and one query, `homeColumn`.

## 75. Postgres refuses a shared item in a private dashboard

**Chosen:** a second foreign key that applies only to shared items, pointing at a column that only shared dashboards have. The app checks first and explains, but a bug there still can't save it. This key is checked at the end of the transaction, because making a dashboard private and taking out its shared items are separate steps.

**Rejected:** checking only in the app. A trigger, which hides the rule in code that is harder to find and test.

**Taking things out needs a yes.** Making a dashboard private is refused with a count until the request says so. Sharing an item from a private dashboard is refused until the same request takes it out. The count covers only what the person can see, so it never hints at the other's private items.

**Cost:** Drizzle can't describe a key that waits, so that part is written by hand in migration 0012.

## 76. One move at a time per household

**Chosen:** any change to where things are, or to who can see them, first locks the household's row. Otherwise two people could each put one dashboard inside the other at the same moment. Each change is fine alone, but together they make a loop. Tests on real Neon do exactly that, and fail without the lock.

**Rejected:** a database constraint, because Postgres can't express "no loops" as one. Locking only the dashboards involved, because the ones above them matter too.

**Cost:** two moves in one household wait for each other, for milliseconds. Ordinary edits don't take the lock.

## 77. Progress is counted, not stored

**Chosen:** done and total are counted from the tasks each time, for the person asking. Two people can see different numbers when one has private tasks there.

**Rejected:** a saved number on the dashboard, which can drift, and which would change when the other person adds a private task.

**Cost:** one more query for each list, which is small at this size.

## 78. One Pages screen for dashboards and notes

**Replaced by decision 85** on 2026-12-30, after using it.

**Chosen:** one tab and one screen, dashboards first and notes below, with one tag filter for both. Notes and dashboards keep their own addresses, `/notes/…` and `/dashboards/…`, and the old `/notes` list leads to the new one.

**Why:** a phone has room for four tabs. One screen means a note is still one tap away, and there is no switch to remember.

**Rejected:** a switch between two lists, which hides one of them. Two tabs on a computer and one on a phone, because the two would then have to be learned separately.

**Cost:** notes start lower on the screen as dashboards are added. Only top-level dashboards are listed, which keeps that short.

## 79. A dashboard uses the same form as a note

**Chosen:** the page is the shared editor form, so unsaved text, conflicts, links and export work as everywhere else. What is in the dashboard sits between its name and its text, and is saved separately: ticking off a task there is the same action as on Today.

**Rejected:** separate viewing and editing modes, which add a step before every small change. Saving each field on its own, which would lose the one clear Save button.

**Cost:** settings such as the icon are always on the page, below the text. Live blocks in the next step will let the text decide what is shown, and this fixed list can then move into it.

## 80. The screen warns, and the server still decides

**Chosen:** the form takes a shared item out of a private dashboard as soon as "Shared" is chosen, says so, and puts it back if the choice is undone before saving. Making a dashboard private is asked about only after the server answers with a count, because only the server knows what is in it now.

**Rejected:** counting on the screen, which could be a few seconds out of date and would repeat a privacy rule in a second place.

**Cost:** one extra request in the rare case where something would be taken out.

## 81. Live blocks are drawn by our own components inside the editor

**Chosen:** the editor makes an empty place for each live block, and React fills it with the same rows, calendar and cards as the other screens. The editor ignores clicks and keys inside a block, so ticking off a task there is the same action as on Today, and saves right away. The block's settings belong to the text, and are saved with it.

**Rejected:** BlockNote's own React package. It adds menus we don't use, only to reach a function that takes about 60 lines here. Saving a list of tasks into the text, which would be a second copy that goes stale.

**Cost:** those 60 lines depend on how BlockNote draws a block, so an update of it has to pass the browser tests. A block has no cursor in it, so "Add text above", "Move up" and "Move down" are buttons.

## 82. A live block can name a tag or a person, but never an item or a dashboard

**Chosen:** "This dashboard" is saved as the word `here`. The choices are this dashboard, this one with everything inside, or the whole planner. Each viewer's items are looked up for that viewer, so two people can see different tasks in the same shared block.

**Rejected:** choosing any dashboard for a block. A dashboard is an item, so a shared page would hold the ID of one that may be private, and would then have to say "unavailable", which gives it away.

**Cost:** a block about another dashboard has to go on that dashboard. A deleted tag, or a person who left, shows an error in that block. Ignoring the lost filter would quietly show too much. Live blocks only work on dashboards. One pasted anywhere else says so. An exported file says only what kind of block was there.

## 83. A page gets the oldest format that can hold it

**Chosen:** live blocks came with format 2, but only pages that have one are saved as format 2. All others stay format 1.

**Why:** a tab that was open during the update can keep showing every page it understands, and says "Reload to see this" only where it has to.

**Rejected:** the newest number on every save, which would ask for a reload on pages that never changed. No migration is needed either way.

## 84. The text replaces a fixed list only when it shows everything in it

**Chosen:** a dashboard lists its tasks, events and inner dashboards above its text. Each of those lists goes away once a block in the text shows the same things without a filter, and comes back when that block is removed or filtered.

**Rejected:** hiding the lists as soon as there is any block. A task that no block shows would then be impossible to find on its own dashboard. Always showing both, which lists everything twice.

**Cost:** the page above the text changes while blocks are being added.

## 85. Notes and dashboards each have their own tab

**Chosen:** two tabs, each with its own list and tag filter. A phone has five tabs. Longer names get more room, so all five fit on one line at 320 pixels wide. The + button starts on the kind of item the tab holds. The old `/pages` address opens Dashboards.

**Why:** one screen for both was tried first (decision 78). In use, they turned out to be two different things to look for.

**Rejected:** shorter names or icons alone on a phone, which are harder to recognise.

**Cost:** on the narrowest phones the smallest tab is 42 pixels wide, just under our usual 44. It is 56 pixels tall.

## 86. A pin belongs to a person, not to the dashboard

**Chosen:** a small table of who pinned what. Pinned dashboards show under the tabs on a computer, and at the top of the Dashboards tab on a phone, where the tab bar is full. Inner dashboards can be pinned too. Pinning saves at once and needs no Save button.

**Why:** two people have different things on their mind. A pin on the dashboard itself would rearrange the other person's screen, change its version and appear in the activity log.

**Hidden dashboards:** only a dashboard the person can open can be pinned. If it is deleted or made private, it leaves their list. The pin stays in the table, so undoing or sharing again brings it back. Its owner is never told who pinned it.

**Rejected:** keeping pins on the device, which would make a phone and a computer differ. Choosing the order by hand, until there are enough pins to need it: they are listed by name.

**Cost:** one more table, and every screen now loads the list of dashboards with it.

## 87. The dashboard icon opens its choices when pressed

**Chosen:** one icon in front of the name. Pressing it shows all 16, in rows of 8, or of 4 where there is less room, so every row is full. Choosing one closes them.

**Rejected:** a row that slides sideways, which hides most of the icons.

**Cost:** one more press, for something chosen once.

## 88. A dashboard from Claude is one draft, checked in full before it is shown

**Chosen:** Claude sends the whole dashboard in one tool call: inner dashboards, text, live blocks, tasks, events and tag names. The server turns it into exactly what would be saved, saves it in a transaction and takes that back. Only a draft that passes is shown. It waits on the same kind of card as other approvals, and nothing exists as an item until the button is pressed.

**Why:** a mistake is found while Claude can still fix it, not when the person presses the button. The card is made from the stored draft, so it can't differ from what gets saved.

**Rejected:** one tool call for each item. A plan with 30 tasks would pass the limit of 25 calls and leave half a dashboard behind if it stopped. Saving hidden items and showing them on approval, which would put unapproved things in the database and in every query that has to leave them out.

**Cost:** the draft uses names where saved items use IDs, because nothing in it has an ID yet. Two dashboards in one draft can't share a name.

## 89. Approving saves through the same functions as the screens

**Chosen:** one transaction calls the functions that create a dashboard, a task or an event by hand. All of it is saved, or none. Every entry in the log carries the message's ID, so the existing Undo already covers it, item by item.

**Rejected:** inserting all rows at once. It is faster, but it would be a second copy of the rules for privacy, tags, dates and logging.

**Cost:** about ten small queries for each item, twice: once for the check and once for real. A draft of the largest size takes about 600 each time. During that time the other person can't move things between dashboards. This is why a draft has a limit of 60 tasks and events.

**Undo:** a tag it created stays in the list, as in decision 41: the other person may already use it.

## 90. Changing a draft means replacing it

**Chosen:** the chat remembers only words, so Claude asks the server for the waiting draft, in the same form it sends one, and sends back a new version. In one transaction the new draft gets its card and the old one is marked "replaced". If the old one is approved at the same moment, only one of the two happens.

**Why:** two versions of one plan could otherwise both be approved.

**Rejected:** a tool that changes parts of a draft. It would be a second way to do everything, for something that is at most a few pages long. Keeping the draft in Claude's memory, which a later message doesn't have.

**Cost:** every change sends the whole draft again, which takes Claude longer and costs more than a small edit. One small migration allows the new status.

## 91. A draft is shared or private as a whole

**Chosen:** one choice for everything in it, stated at the top of the card. Items for the other person, or for both, are refused in a private draft.

**Rejected:** a choice for each item. A private task inside a shared dashboard is allowed elsewhere, but in a list of 40 it is easy to miss, and the mistake can't be taken back once the other person has read it.

**Cost:** a mix has to be made by hand afterwards.

## 92. Claude chooses dates in a draft, and the server says which weekday each one is

**Chosen:** elsewhere Claude sets a due date only if the person gave one. A plan is different, so there it spreads the tasks itself. The server refuses dates that have passed and answers with the weekday of every date, so that Claude can correct a slip. It also gives Claude the Mondays of the next four months.

**Why:** working out weekdays is something a model gets wrong, and the server never does.

**Cost:** whether the plan is sensible is still up to Claude, which is why the card shows every date.

## 93. Every note has the same icon

**Chosen:** a note shows one fixed page icon in the list and beside its title, in the same place as a dashboard's icon. It isn't stored, and it isn't a button.

**Rejected:** choosing an icon for each note, like a dashboard. The household has a few dashboards, and an icon helps to tell them apart. Notes are many and short-lived, so choosing one would be a small chore each time.

**Cost:** the icon says "this is a note", not which note it is. Choosing one later needs a migration.

## 94. Reworking a dashboard is one set of changes, approved or refused as a whole

**Chosen:** Claude opens the dashboard, then sends everything it wants to add, change, move or delete in one tool call. The server tries it in a transaction, takes it back and shows it on one card. The button saves all of it in one transaction. This also holds for adding a single task to a dashboard from chat.

**Why:** the parts depend on each other. Moving six dates and deleting the task that no longer fits only makes sense together. One path also means one card, one Undo and one set of checks. It runs through the same code as a new draft (decisions 88 to 90).

**Rejected:** letting Claude use the existing single-item tools. The sixth change would be held while five were already saved, so a plan could stay half reworked. A button for each change, which is many presses for one decision.

**Cost:** the person can't approve only part of it. They ask Claude for a different version instead.

## 95. If anything in it changed since Claude looked, nothing is saved

**Chosen:** the stored changes hold the version of every item they touch. Approving locks those items and compares. One mismatch refuses everything, and the card says to ask Claude to look again. An edit to something that isn't in the changes doesn't matter.

**Why:** what the person approved was written for the items as they were. Deleting is checked too, although deleting on a screen isn't: the other person may just have rewritten that task.

**Rejected:** saving the parts that still fit, which breaks decision 94. Overwriting the newer edit.

**Cost:** on a busy day, a card that has waited for hours is likely to be refused.

## 96. Deletions are listed by name, come first, and are named on the button

**Chosen:** a task or event is deleted only if Claude lists its ID as a deletion. Leaving something out never removes it, and the card says that anything not listed stays as it is. Deletions are at the top in red, and the button then reads "Save and delete 2 tasks". Text that would go is shown as well.

**Rejected:** Claude sending the whole new version of the dashboard, with the server working out the difference. One forgotten task would look the same as one meant to be deleted. A second button only for deletions, which would split the set.

**Limit:** Claude can't delete a dashboard, or change who can see one. Both affect more than the card could show, and both take two presses on the dashboard's own page.

## 97. New items can be seen by whoever can see the dashboard they go in

**Chosen:** Claude doesn't choose. An item added to a shared dashboard is shared, and in a private one it is private. The card says which for each new item. Existing items keep their own setting, and a move that breaks the rule about private dashboards is refused.

**Rejected:** a choice for each item, for the reason in decision 91.

**Cost:** a private task in a shared dashboard has to be added by hand.

**Also:** Claude sees only the items this person may see, and isn't told that others exist.

## 98. Finishing a repeating task creates the next one

**Chosen:** the finished task stays as it is, and a new one is created in the same transaction. The finished one keeps a pointer to it. Finishing locks the task first, so if both people do it at once, the second finds it already done. The pointer stops a second one when a task is reopened and finished again.

**Rejected:** moving one task's date forward, because it loses the record of what was done and when. Also making many copies in advance, because every edit would have to reach all of them and missed chores would pile up. Also working dates out from a rule, as events do, because each task needs its own "done", notes and ticks.

**Cost:** the calendar shows only the next one. A goal dashboard with a repeating task in it never reaches 100%.

**Also:** the new task belongs to the owner of the old one, whoever finished it. Otherwise finishing someone's chore would pass on the right to make it private. Links are copied without log entries of their own: they are part of the new task, and an entry could hint at a link that the person finishing it can't see.

## 99. The next date is after both the due date and today

**Chosen:** step from the due date by the rule until the date is after both. Bins due Monday and done on Wednesday come back next Monday. The day of the month is saved separately, so January 31 gives February 28 and then March 31.

**Rejected:** counting from the day it was done, because weekly chores would drift. Also counting every date from the first one, as events do: changing "every month" to "every 2 months" halfway could then skip the wrong months.

**Cost:** jobs such as changing a filter, where the time since the last one matters, need their date changed by hand if done late.

**Also:** "today" is sent by the device, because the server doesn't know the time zone. The server accepts it only within a day of its own date, and otherwise uses its own, so finishing never fails because of a wrong clock.

## 100. Changing the due date moves the schedule

**Chosen:** a bin day changed from Monday to Tuesday stays on Tuesdays. There is only one open task, so what it shows is what it does.

**Rejected:** keeping the old schedule, because then nothing on screen would explain why the next one is on another day.

**Cost:** putting one off by a day also moves the later ones, until the date is changed back.

## 101. One box, and Claude only when chosen

**Chosen:** one box for searching, adding and asking Claude. It shows which line Enter will choose, and contacts Claude only when "Ask Claude" is selected.

**Rejected:** separate boxes, which take room and make people choose before typing. Also guessing when a request is meant for Claude, because each message costs money and sends household data out.

**Cost:** adding a task with only a title takes one step more than a box that only adds.

## 102. Color scheme and brightness are separate

**Chosen:** Warm or Pink is saved to the account, because it is a personal taste. Light, dark or device is remembered on each device, because it depends on the screen and the room.

**Rejected:** one list of four themes, because following the device would then be impossible without also changing the color.

**Cost:** every screen has to be checked in four combinations.

**Also:** "shared", errors, tags and person colors don't follow the scheme, so they mean the same to both people.

## 103. A profile photo belongs to its person

**Chosen:** only that person can change it, and only signed-in members of the household can load it. The server makes a new small image from the upload, which also drops location and other metadata.

**Rejected:** a public address that is hard to guess, because anyone with the link could open it for good. Also the Google account's photo, because it loads from another website.

**Where they are stored:** see 120.

## 104. How often and every how many are two fields

**Chosen:** the task form asks "Repeats" (Daily, Weekly, Monthly or Yearly) and then "Every" with a number, such as 2 weeks. Choosing one without a due date fills in today, where it can be seen and changed.

**Rejected:** a list with entries such as "Every 2 weeks", because it either leaves some out or gets long. Also refusing to repeat until a due date is chosen, because the form can offer the likely answer.

**Cost:** two more fields appear once a task repeats. A task that happens once shows only one.

**Also:** events keep their simpler list. Both use the same component, so the wording and the last date can't drift apart.

## 105. Deleting or moving a repeating task says what else it does

**Chosen:** deleting an open one asks first: "Deleting it also stops it repeating." Other tasks are still deleted at once, with Undo. Claude's card says the same, and that moving a due date moves the ones after it. The server marks the change for the card from what it looked up, not from what Claude says.

**Rejected:** relying on Undo alone, because it is gone after a few seconds and the missing chore is noticed a week later. Also asking "only this one or all?" as events do, because only one task exists at a time.

**Cost:** one more press. The mark is from when the change was asked for, so a card can be out of date if the other person changes the pattern while it waits.

**Also:** a page left open from before the update doesn't know the mark, so it doesn't offer the card at all until it is reloaded.

## 106. Adding and changing tasks no longer use strict tools

**Chosen:** these two tools join the event tools in going without strict mode, now that they also have a repeat rule inside them. Our own check on every call stays, and Claude is told what was wrong and can try again.

**Rejected:** keeping them strict. The API refuses every message if the strict formats are too complex together, so one field too many would turn off the whole chat, not only repeats. That limit can only be tested by paying for a real call.

**Cost:** Claude can now and then send a wrong format and need a second try.

## 107. Enter never starts on Claude, and waits for the search

**Chosen:** Enter starts on the first match, or on "Add task" when there is none. The line is marked and says "Enter". "Ask Claude" has to be moved to or pressed, even when it is the only line. While the answer for the current text is on its way, no line is marked and Enter does nothing. Changing the text starts over.

**Rejected:** keeping the marked line while new matches load, because Enter could then open something that no longer fits the text, or that slid under it at the last moment. Also remembering that someone chose Claude after they type on, because that is how a message is sent by accident.

**Cost:** pressing Enter within about a quarter of a second of typing does nothing, and it has to be pressed again.

## 108. The box uses the search Claude already had

**Chosen:** the same query as `search_notes`, now with dashboards, and with finished tasks last. What it finds is then loaded by the code that shows links, so both lists look the same and access is checked twice. Claude's tool still leaves out dashboards, which it has its own tool for.

**Rejected:** searching in the browser. It has no text of tasks and events, and would need all of it. Also a second query for the box, because the privacy rule would then live in two places.

**Cost:** two short rounds to the database for each search. Typing is sent after a pause of 150 ms, so a word is one or two searches and not one for each letter. It is a POST, so the text stays out of request logs.

## 109. The add form opens in a window on a computer too

**Chosen:** a box and an Add button at the top of every screen, instead of a form that is always open. Pressing beside the window closes it, as on a phone.

**Rejected:** keeping the form beside the box, because two fields at the top would both look like the place to type.

**Cost:** adding several tasks in a row opens the window each time. If the next title is already typed when a slow save finishes, the window stays open so nothing is lost.

## 110. The chat's state sits above every screen

**Chosen:** the conversation is held around the whole app instead of in the chat panel, so the box can send a message through the same code. It isn't sent twice, and a half-typed message in the chat is kept.

**Rejected:** a second way of sending from the box, which would need its own handling of lost connections and answers that arrive late.

**Cost:** while Claude answers, the box can't ask something else. It says so and leaves the line out.

## 111. The photo is blurred once, before it ships

**Chosen:** a 30 KB copy of the photo, already blurred, behind everything. Panels are 86% solid, with no live blur. The photo sits in a fixed layer of its own, because iPhones can't keep a page's background still while it scrolls.

**Rejected:** CSS `backdrop-filter`, the usual way to make frosted glass. It blurs again on every scrolled frame, for every panel, which is slow on phones. Against a photo that is already blurred it looks almost the same.

**Cost:** changing the photo means making a new blurred copy. A panel over another panel wouldn't look frosted, so windows and floating bars are fully solid. Someone who asks their device for less transparency or more contrast gets plain solid colors and no photo.

**The photo:** listed as CC0 (free to use, no credit needed) in Openverse's catalog, as rawpixel image 6063182. The source page blocks automated visits, so the license there has to be checked by a person.

## 112. Teal only means shared

**Chosen:** a white icon in a teal circle next to the word "Shared", the same in every theme. Buttons and chosen options became near-black. The two people are blue and gold instead of teal and coral, and the teal tag became brown.

**Rejected:** keeping teal for one person or for buttons. A color with two meanings has none. Also mapping the old names to new colors in the browser only, because the database would then say "teal" about someone who is blue.

**Cost:** a migration that changes stored colors. It runs just before the new version goes live, so for a minute or two the old version shows people and brown tags without a color. A tab left open from before can't create a tag in the old default color until it is reloaded. Nothing else is lost.

## 113. Text on the photo is darker than text on a panel

**Chosen:** one variable for quiet text, set darker on the photo and set back by every panel. Components keep saying "quiet" and don't need to know what is behind them. Red text only appears on panels.

**Rejected:** a stronger veil over the photo, which would wash the room out. Also a separate class for text on the photo, which is easy to forget.

**Cost:** quiet text on the photo is close to normal text, so size and weight have to show what matters.

**Check:** contrast is measured against the real pixels behind each piece of text, on seven screens at four sizes. All of it is at least 4.5 to 1.

## 114. A rail of icons on a computer, floating tabs on a phone

**Chosen:** icons only on a computer, with the name on hover and for screen readers. Pinned dashboards stay in the rail as icons, and are also a card on Today with their progress. A phone keeps words under its icons, because it has no hover.

**Rejected:** a menu that opens and closes, which is one more thing to manage. Also dropping pinned dashboards from the rail, because they would then be two steps away from every other screen.

**Cost:** two pinned dashboards with the same icon look the same until hovered.

## 115. Today greets, and its sections are cards

**Chosen:** a greeting by this device's clock, the date and how much is left. Below it, tasks on the left and the day's events and pins on the right. The cards follow the width of their column, not the window, since the chat takes part of it. On a phone the order is late, today, events, pins, then the rest.

**Rejected:** choosing the greeting on the server, which doesn't know the time where the reader is. The page shows an empty line there for an instant instead of a wrong greeting.

**Cost:** the heading no longer says "Today". The tab, the page title and screen readers still do.

## 116. The server draws the right theme

**Chosen:** the server knows both choices before it sends anything. It reads the color scheme from the account and the brightness from a cookie, and writes them on the page's first tag. The styles do the rest, so no script has to run first. "Same as device" is a plain media query, which also reacts when the device changes at sunset.

**Rejected:** remembering brightness in the browser's local storage, as Mine or Everyone is. The server can't read that, so the page would need a script that blocks drawing, or it would flash. Also a cookie written by a script, because Safari deletes those after seven days. The server sets ours.

**Cost:** one small extra query per page load. A cookie lasts 400 days at most, and after that the device decides again.

**Check:** pages were recorded frame by frame on a slow connection, with the device set to the opposite brightness. No frame had the wrong theme.

## 117. One list of colors, with light and dark side by side

**Chosen:** each color is written once as `light-dark(light, dark)`. Pink replaces only what differs from Warm. Components keep using the same names and don't know which theme is on. Pink has its own background, so the photo isn't downloaded there.

**Rejected:** a class such as `dark:` on every component, which is easy to forget in one place. Also four full lists, which drift apart.

**Cost:** the build rewrites `light-dark()` for older browsers, so the finished styles are harder to read. The browser's own bars can't read these colors, so four background colors are repeated in the layout. A test checks that they match.

## 118. Shared and the two people look the same in every theme

**Chosen:** the teal, blue and gold discs keep their exact color, with light symbols and letters on them, even in the dark. Tags keep their color names, but are lighter in the dark. Errors are orange-red instead of pink-red, and always come with a sign and words.

**Rejected:** lighter discs in the dark, because then "shared" would have two colors. Also telling anything apart by color alone. People with red-green color blindness can't separate the pink and gray tags, so tags always show their name.

**Cost:** the discs stand out a little less in the dark.

**Check:** text contrast in all four combinations is at least 4.5 to 1, against the real pixels. A test makes sure that Pink never changes shared, people or tags.

## 119. One Appearance window, and the device decides until you do

**Chosen:** a button next to Sign out opens both choices, each with a line that says where it is saved. The page changes at once behind the window. If saving fails, it changes back and says so. Everyone starts with Warm, in the brightness of their device.

**Rejected:** a settings page, for only two choices. Also starting in light for everyone, because then a device set to dark would be ignored until someone found the button.

**Cost:** another device that is already open shows a new color scheme only after it loads the page again.

## 120. Profile photos live in the database

**Chosen:** a small table with at most one row per person, holding a 256-pixel WebP. The same connection, sign-in and household check protect it as everything else, and the development and production databases are already kept apart. Replacing a photo is one write, so no old file can be left behind.

**Rejected:** a private Vercel Blob store. It is the better home for many or large files, but for two tiny ones it adds a second service, a second place to get access wrong, and a separate store and guard for previews.

**Cost:** a photo the browser hasn't kept takes a database read. A removed photo stays in Neon's restore history until that runs out, up to 6 hours on the free plan. If file attachments are ever added, they belong in file storage, and this should be looked at again.

## 121. The server redraws every photo and never trusts the file

**Chosen:** the browser sends only the cropped square, so a large phone photo never travels whole. The server doesn't rely on that. It stops reading after 2 MB, and accepts only JPEG, PNG and WebP, recognized by their first bytes. It refuses anything over 25 million pixels, turns the picture upright, and draws a new one. Only pixels are copied, so location and other metadata can't come along.

**Rejected:** trusting the file's name or declared type, because both can say anything. Also removing metadata from the original, because one missed field would leak where it was taken.

**Cost:** `sharp` is now a direct dependency. Next.js already installed the same version. The original can't be recovered, so cropping differently means choosing the file again.

## 122. A photo's address changes with the photo, and is checked every time

**Chosen:** each upload gets a new random address, so nobody keeps seeing the old picture. The browser may keep a copy but has to ask before using it, so it stops loading after signing out. Asking for a photo from another household answers the same as for one that doesn't exist. The request to change a photo has no field for whose it is. It is always the signed-in person's.

**Rejected:** letting the browser reuse it for a year without asking. It saves a small request on each page load, but on a shared computer the photo would still open after signing out.

**Cost:** one small request per person on each page load. Until it is answered, the initial shows. The other person sees a new photo after they load the page again.

## 123. You change your photo by pressing it

**Chosen:** your own picture in the menu opens a window to choose, replace or delete it. The area that can be pressed is larger than the picture. Deleting is held like other deletes that can't be undone. If saving fails, the crop stays so it can be tried again.

**Rejected:** a place in the Appearance window, because that is how the planner looks to you, and a photo is how you look to someone else.

**Cost:** nothing on screen says a picture can be pressed, apart from its tooltip on a computer.

## 124. The save button itself says "Saved"

**Chosen:** on a note's or dashboard's page, the button reads "Saved" with a tick while there is nothing to save. Right after saving, a ring spreads from it and the tick draws itself, then it fades to rest. With reduced motion, the tick doesn't draw. Screen readers still hear "Saved".

**Rejected:** a message at the edge of the screen, because it is far from where you pressed and appears often. Also animating the whole page, which would distract from the text.

**Cost:** the button can't be pressed while it says so, the same as before.

## 125. A task's time is optional, and has no time zone

**Chosen:** a task can have a time such as `14:30`, kept as plain text beside its date. It means that time on the clock of whoever looks, like the date itself. The database refuses a time that isn't real, and a time without a date. Clearing the date clears the time on the server, so someone who didn't know about the time, or Claude, can't get stuck. In the form, picking a time without a date fills in today.

Within a day, tasks with a time come first, in order, and then the others. In the calendar they sit among the events. In the week view they are half an hour tall, the least that fits a name, with the circle that marks a task. A task still counts as overdue only once its day has passed.

**Rejected:** a moment with a time zone, as events have. "Take the bins out at 7" should not become 6 on a trip, and nobody else has to be there at the same moment. Also rejected: one column for the date and time together, because most tasks have no time and would need a made-up one. Marking a task as late from the minute it was due, which would turn a household list red all day. Postgres's own `time` type was a close call, but it accepts seconds and 24:00, and returns a different format from the one the form uses. The check on the text allows exactly what the form can send.

**Cost:** two people in different time zones see the same number, not the same moment. There are no reminders, so a time only sorts and informs. A task that isn't high priority but has a time comes before a high priority one without.

## 126. A trash button first, then hold to delete

**Chosen:** on a note's or dashboard's page, deleting starts with a small trash button. Pressing it turns it into the hold-to-delete button in the same place. Pressing anywhere else, Escape, or moving on with the keyboard turns it back. A page holds a lot, and its buttons sit where a thumb rests, so a stray press should do nothing. After deleting there is still an Undo.

Enter held down on the trash button can't run on into the next step, because repeats of a held key are ignored.

**Rejected:** turning back after a few seconds, which would hurry anyone who is slow to press. A question in a window, because people learn to press through those. The same two steps for tasks and events, which are small, already behind an extra press to open, and quick to undo.

**Cost:** deleting takes two actions and about a second. Notes used to take one press.

## 127. Installing is offered at the end of Today

**Chosen:** the planner describes itself in a manifest, so a phone or computer can give it an icon and its own window. A card at the end of Today offers it. In Chrome, Edge and on Android, a button opens the browser's own question. An iPhone and Safari on a Mac don't let a page do that, so the card shows the steps. It never appears in the installed app or in a browser that can't install, and "Not now" hides it on that device for good.

It comes last because Chrome may only make its offer after a while. Nothing above it moves when it appears.

**Rejected:** a permanent button in the menu, which is full on a small phone, for something each device does once. A window that opens by itself. An app in the App Store, which costs money each year and needs a review for every change.

**Cost:** on an iPhone, the installed app doesn't share the browser's sign-in or unsaved text, so you sign in once more. Safari can't tell us that the app is installed, so the card stays there until "Not now". The icon and the first flash of color are the same in every theme, because the browser reads the manifest without signing in.

## 128. A small script explains a missing connection, and stores nothing

**Chosen:** a service worker, a script the browser keeps ready in the background. It does one thing: if a page can't be opened, it shows "No connection" with a button to try again. The installed app has no address bar or reload button, so without this it could be a dead end. The message is written inside the script, so it needs no storage at all. It skips signing in, saving and data, and starts only after signing in.

**Rejected:** keeping pages for reading offline. That would leave household data on the device after signing out, and show old lists as if they were current. A ready-made library, which is made for exactly that. No script, since browsers no longer need one to install, but then an iPhone decides what to show.

**Cost:** one more part between the browser and every page. A mistake in it could affect opening the planner, so it is short and tested, and passes on whatever the server answers. Removing it one day takes a replacement that unregisters itself, because deleting the file leaves it on devices. The message follows the device's light or dark setting, not the planner's theme.

## 129. An installed iPhone app exports through the share sheet

**Chosen:** in the installed app on an iPhone, "Export as a file" opens the share sheet, where the file can be saved to Files or sent on. WebKit has reports of downloads there failing without a word, or leaving the app stuck on a screen with no way back. Everywhere else it still downloads. If the sheet can't be used, it falls back to the download.

**Rejected:** the share sheet on every device, which is an extra step on a computer.

**Cost:** two ways to do one thing, and the iPhone's can only be fully tested on an iPhone.

## 130. Empty lists carry the button that fills them

**Chosen:** an empty Today, Notes or Dashboards says what belongs there and has a button that opens the add window on the right type. When a list is only empty because of a tag filter, it says so and has no button, because adding isn't the answer there.

**Rejected:** relying on the Add button at the top or the round one on a phone. It works, but the sentence said "Add one" without offering a way to. Sample items to start with, which someone would then have to delete.

**Cost:** two buttons for the same thing on an empty screen. It goes away with the first item.

## 131. What an error says depends on what can be done about it

**Chosen:** each kind of failure has its own answer.

- A list that stops refreshing keeps showing what it has and says it may be out of date. If there was nothing to show yet, it says it is still trying, which it is.
- A note or dashboard that couldn't load has "Try again". One that is gone, or that belongs to the other person, only says it is unavailable, since trying again can't help. Both cases use the same words, so nobody learns that a private item exists.
- Being signed out always comes with a link to sign in.
- A wrong address, and a planner that can't open at all, have a page in the planner's own look with one button. Both can be seen without signing in, so they say nothing about the household.

**Rejected:** one message for everything, which would offer "Try again" where it can't work. Showing the technical error, which helps nobody here and could give something away. Those stay in the server's log.

**Cost:** more wordings to keep consistent. They live in a few shared components, with tests.

## 132. The polish check is measured, not only looked at

**Chosen:** a script opened the main screens and windows, the empty ones, the failing ones and sign-in, in Warm and Pink, light and dark, at 1360, 390 and 320 pixels wide. It measured sideways scrolling, text size, contrast, button size and labels that wrap. A second one pressed Tab through the main pages and checked that every stop has a visible ring. The pictures were then looked at by eye, for the things a script can't judge.

It found the unstyled "404" page, a button label that wrapped on a very small phone, and the editor, which only changed its border color when focused. All three are fixed.

**Kept on purpose:** the search box has no ring. It is the first field in its own window, and the cursor shows where you are. Suggested questions in the chat, and events in the week view, may take two lines, because they are content rather than button labels.

**Cost:** the scripts aren't part of the repository, so a later change isn't checked automatically. They drive a real browser against a real database, which is slow and easy to break. The rules that can be tested quickly are in the unit tests.

## 133. Postgres checks the permission rule as well

**The questions from decision 2:** the access layer has grown to about 113 query statements in 17 files, which is more than anyone will review again each time. The history shows no test that caught a missing filter, but a mistake fixed before it was saved would leave no trace. The demo adds many households of strangers, so a missed filter would now show one stranger's text to another.

**Chosen:** row-level security, in both apps. The app still puts the filter in every query. Postgres then applies the same rule again, so a query that forgets it returns nothing extra.

- The rules bind a role called `planner_app`, which can't skip them, owns no tables, and can't change or delete the activity log.
- `withViewer` tells Postgres who is asking, inside the request's transaction. The setting ends with the transaction, so Neon's pooler can't carry it over to the next person. If nobody is set, the tables look empty.
- Tags on an item, and changed dates of an event, follow the item they belong to.
- There is one exception. A finished repeating task must have only one next task, even if its owner has hidden that one. A small function looks past the rules in that household and answers only yes or no.

**Rejected:**
- Only the app's filter with more tests. It is simpler, but still a single barrier.
- Rules for the household only. That would protect the demo's visitors from each other, but not one member's private items from the other.
- Connecting as the owner and switching to the limited role in each transaction. It would save a second connection string, but code that forgot to switch could see everything. Signing in as the limited role fails safely.

**What it doesn't cover:**
- Users, sessions, memberships and profile photos have no rules, because sign-in reads them before anyone is known. The app's own checks protect them, as before.
- Links are visible to the whole household in the database. They hold only IDs, and the next repeating task has to take over links that the person finishing it can't see. The app still hides them.
- It guards against our mistakes, not against someone who controls the server, because the server says who is asking.

**Cost:** each request makes three more short trips to the database, and reads that ran side by side now run one after another on one connection. A lint rule enforces that. From a computer 53 ms away from Neon, loading tasks and tags went from about 65 ms to 325 ms. The live site runs in the same region as its database, where a trip should take only a millisecond or two. That is measured there before the role is switched. A new table needs its own rules and permissions, and a test fails until it has them.

**Found while checking it:** a connection that dropped could crash the server, not just the request using it. Requests now hold a connection for a whole transaction, which made that likelier. `createPool` handles it.

**Order:** the owner of the tables isn't bound by the rules, so adding them changes nothing until the app signs in as `planner_app`. Going back means restoring the old connection string.

## 134. Each barrier is tested without the other

**Chosen:** tests of the access layer run twice. Once as `planner_app`, with both barriers. Once as the owner, where only the app's filter counts. The test setup wraps every function of the access layer, and stops if one is written in a way it can't wrap.

**Why:** with both on, each hides the other's mistakes. This was tried: with the app's item filter removed, every test still passed as `planner_app`, and 187 failed as the owner.

**Rejected:** a few tests only for the database's rules. They exist too, but wouldn't show that the rules let everything else through.

**Cost:** `npm test` takes several seconds longer, and the wrapping is a little hidden, in `vitest.config.mts`.

## 135. The demo has no chat

**Chosen:** no Claude key in the demo. The member decided this on 2026-12-30.

**Rejected:** a cheaper model with a few messages per visitor, which was estimated at $3 to $9 a month if fully used. Scripted replies, which would look like the feature without being it.

**Why:** strangers can't run up a bill or misuse a key that isn't there.

**Cost:** visitors can't try the most unusual part of the app. Screenshots and the README have to show it.

## 136. Every demo visitor gets their own household

**Chosen:** a made-up household for each visitor, deleted after 24 hours, with a switch between its two people.

**Rejected:** one shared demo household, where strangers would see what others type and could spoil it. Google sign-in, which puts people off and collects real email addresses.

**Why:** switching between Alex and Sam is the quickest way to show what private and shared mean.

**Cost:** it needs limits and cleaning up, and a second way to sign in that must never work in the household app.
## 137. On a computer, dates have a field of our own

**Chosen:** with a mouse or trackpad, a date is three small boxes in one field, in the order this device writes dates. The cursor moves on once a part can't be anything else: "3" is March at once, while "1" waits, because it could be 10, 11 or 12. Typing a month fills in this year, or next year if that month has passed. A year typed by hand stays. The form refuses an unfinished or impossible date with a message, and the arrow keys and pasting work. A phone still opens its own date picker.

**Rejected:** the browser's own field with its calendar button hidden. It says nothing about a date until all of it has been typed, so the year can't follow from the month, and each browser opens its calendar in its own way. A date picker library, which is mostly a calendar, the part that isn't wanted.

**Cost:** a field to maintain, with its own keyboard and screen reader behavior. The rules are plain functions with tests, apart from the screen. A touchscreen laptop counts as whatever its main pointer is.

## 138. A deleted item stays on screen until its row has folded

**Chosen:** the server deletes first. The item is then marked as going, its row folds away in about half a second, and only then does it leave the lists and are the true lists fetched. A note's or dashboard's page loads the list it goes back to as soon as the trash button is pressed, so the list is ready when the deletion is. Undo during the fold simply stops it.

**Why:** a recording showed two causes. The page asked for the list only after the deletion, so it stood still for both. And the row vanished in one frame, with everything under it jumping up.

**Rejected:** taking the item out at once and animating a copy, which breaks when it was the last one and its whole list goes too. Going back before the server has answered, which would have to undo itself after a failure. The browser's View Transitions, which animate the whole page for a change to one row.

**Cost:** for about half a second the lists hold something that is already deleted. It can't be pressed in that time. Deletions by the other person or by Claude still disappear without the animation.

## 139. The limited role is switched on in dev first, by a command

**Chosen:** `npm run db:limited-role` makes a random password, sets it for `planner_app`, tries it through the pooler and saves it in `.env.local`. It shows no secret and refuses the production database. Migrations and tests keep signing in as the owner, because they create tables and databases.

**Rejected:**
- Typing the password by hand, which is easy to get wrong and leaves it in a clipboard or an editor.
- Making the role in Neon's console. Roles made there may skip row-level security, so the rules would do nothing.

**Speed,** measured from Vercel's build machine in the same region as the dev database. It used made-up data: 3,000 tasks and 1,000 events in each of two households. Each figure is the middle one of 60 runs, in milliseconds.

| | Owner | Limited role |
|---|---|---|
| Tasks and tags | 20.1 | 21.0 |
| Dashboards | 20.2 | 19.4 |
| Six weeks of events | 12.2 | 11.9 |
| Notes | 13.6 | 13.1 |
| Search | 35.1 | 33.4 |
| Add a task | 7.2 | 6.7 |

The rules themselves cost nothing that can be told apart from chance. What costs time is telling Postgres who is asking (decision 133): tasks and tags took 10 ms without it. The app has done that since the rules were added, so switching the role adds nothing noticeable.

**Cost:** two connection strings with different roles, and running the command again replaces the password, so any other place that uses it must be updated too.

## 140. A member switches production, with a command that never shows the password

**Chosen:** `npm run db:limited-role production` asks for the owner's connection string without showing it, refuses any other database, sets a new password and tries it. It copies the new connection string for Vercel, then empties the clipboard. The server logs the name of the role it uses, so anyone can check that the rules apply.

**Why this is safe to do on a live site:** the running site keeps its old settings until the next deploy, so the switch happens in one moment and all of it can be undone. Vercel keeps the settings of each deployment, so rolling back to the one before also brings back the owner's connection string.

**Rejected:**
- Setting the password in a migration or in Neon's query editor. Both keep a copy of it.
- Refusing to start as the owner. It would guarantee the rules, but would also block the quickest way back if something went wrong. The log line is enough for now.

**Cost:** once the site uses the role, running the command again breaks the site until Vercel has the new password. The command says so and asks first.

**Found while rehearsing it:** the question appeared just before the terminal stopped showing input, so a very fast paste was visible. The terminal is now silent before the question appears.

## 141. The demo is the same code with one setting, and the database has the last word

**Chosen:** `DEMO_MODE=on` turns the app into the demo. Three separate things keep it out of the household app:

1. **Settings:** the app refuses to start if that setting is beside Google's, the allowlist or a Claude key. The household app can't start without the first three, so there is no working combination of both.
2. **Code:** the demo has its own sign-in object. The household app's has no function that signs anyone in without Google, instead of one that is switched off.
3. **Database:** only the database function `start_demo_household()` can make a demo household. It refuses if the database holds a real household or a Google account. The app's role can't write to the table that marks a household as a demo.

**Rejected:**
- A separate copy of the code for the demo. It would fall behind, and would no longer show the real app.
- Better Auth's plugin for anonymous users. It adds a public address that makes users, and columns to everyone's table.
- A column on `households` for when it ends. The app may change that table, so a mistake could give a real household an end.

**Why:** a second way to sign in is the riskiest part of this milestone. If any two of the three fail, the third still holds.

**Cost:** more code for sign-in, and a rule that lives in the database, so changing it takes a migration.

## 142. The sample household is made by the app's own functions

**Chosen:** a new demo adds its tasks, events, notes and dashboards through the same functions as the screens, first as Alex and then as Sam. Dates are counted from the visitor's own today.

**Rejected:** a template household copied by one SQL statement. It is much faster, but skips every check, and would need changes whenever a table does.

**Why:** the sample can't hold anything the app wouldn't allow, and the tests notice if it stops working.

**Cost:** about 250 questions to the database for each visitor. That is well under a second when the server is beside the database, but about 15 seconds from a computer at home.

**Also different in the demo:** switching person loads a whole new page, so nothing the first person saw stays in memory. Screens never ask for changes by themselves, because nobody else makes any there. Visitors' network addresses aren't saved with their sessions.

## 143. The demo's limits live in the database

**Chosen:** the function that makes a demo household also checks the limits, one visitor at a time. A trigger on the activity log stops a household at 500 changes. Every change to an item writes to that log in the same transaction, so refusing the line undoes the change. The amounts are in the README.

**Rejected:**
- Counting in the app's memory. Vercel runs several copies, and each would count from zero.
- A counter service such as Redis. It is one more account and one more thing that can fail.
- A check in every function that adds something. One would be forgotten.

**Why:** asking many times at once can't slip past a limit, and a new feature is limited without anyone thinking of it.

**Cost:** changing an amount takes a migration. Someone who makes ten demos in ten minutes makes others wait. For a real household, each change does one extra look at an empty table.

**Privacy:** to count per visitor, we keep a keyed fingerprint of their network address, never the address. It is deleted with the household.

## 144. Ended demos are deleted at the next start, and once a day

**Chosen:** access ends exactly after 24 hours. The deleting happens when the next demo starts, or in a daily job. So the data can stay up to about a day longer, but nobody can open it. The job's address needs no password, because it can only delete what is already due. It doesn't exist in the household app.

**Rejected:** a job every hour, which Vercel's free plan doesn't allow. A password for the job, which would be one more secret protecting nothing.

**Why `vercel.ts` instead of `vercel.json`:** both projects build from the same code, and only the demo should have the daily job. A `.ts` file can look at the setting.

**Cost:** a new table that belongs to a household must be added to the function that deletes. A test looks up every such table and fails if one is left with rows.

## 145. Vercel's free bot check, and an honest limit on what it protects

**Chosen:** BotID's basic check on the button that starts a demo. If the check fails or can't run, no demo starts. Only the demo's start page loads its script. A firewall rule in the demo's Vercel project limits requests per address.

**Rejected:** a puzzle to solve, which annoys people and needs another account. Leaving it out, because the limits alone would let one script use up the day's 50 demos.

**What remains:** both projects share the free allowance of one Vercel account. Above it, Vercel can pause everything, including the household planner. The limits, the firewall rule and pausing the demo by hand make that unlikely, not impossible. The household planner's own address can already be flooded in the same way today.

**Cost:** strict content blockers can stop the check, so those visitors are told to turn theirs off for the page.

## Known issues

- `npm audit` reports a moderate esbuild advisory through `drizzle-kit`. It concerns esbuild's development server, which `drizzle-kit` doesn't run, and the tool isn't part of the deployed app.

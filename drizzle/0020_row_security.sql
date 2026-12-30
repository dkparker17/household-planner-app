-- Row-level security: Postgres itself refuses rows the viewer may not use, even if a query
-- forgets its filter. See decision 133.
--
-- The rules apply to `planner_app`, a role that may not skip them. They do nothing for the role
-- that owns the tables, so this migration changes nothing until the app signs in as `planner_app`.
-- It can't sign in yet, and has no password here: a password must never be in a migration.

-- Roles belong to the whole server, so another database on it may have made this one already.
DO $$ BEGIN
	CREATE ROLE planner_app NOLOGIN;
EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
END $$;
--> statement-breakpoint
-- Who is asking, as set by `withViewer` for one transaction. Empty if nobody said, and then no rule matches.
CREATE FUNCTION viewer_id() RETURNS uuid LANGUAGE sql STABLE
	AS $$ SELECT nullif(current_setting('planner.user_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION viewer_household() RETURNS uuid LANGUAGE sql STABLE
	AS $$ SELECT nullif(current_setting('planner.household_id', true), '')::uuid $$;
--> statement-breakpoint

-- What the app may do at all. Nothing is granted for tables added later, so a new one fails until its
-- migration decides. The activity log can only be read and added to.
GRANT USAGE ON SCHEMA public TO planner_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON users, accounts, households, household_members,
	tasks, events, notes, dashboards, links, chat_messages, chat_confirmations TO planner_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions, verifications, profile_photos,
	tags, task_tags, event_tags, note_tags, dashboard_tags, event_dates, dashboard_pins TO planner_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON activity_log TO planner_app;
--> statement-breakpoint

-- Items: the same rule as `accessibleTo`. The parts in brackets are worked out once for each query, not for each row.
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY viewer_may_use ON tasks TO planner_app
	USING (household_id = (SELECT viewer_household()) AND (visibility = 'shared' OR owner_id = (SELECT viewer_id())));
--> statement-breakpoint
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY viewer_may_use ON events TO planner_app
	USING (household_id = (SELECT viewer_household()) AND (visibility = 'shared' OR owner_id = (SELECT viewer_id())));
--> statement-breakpoint
ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY viewer_may_use ON notes TO planner_app
	USING (household_id = (SELECT viewer_household()) AND (visibility = 'shared' OR owner_id = (SELECT viewer_id())));
--> statement-breakpoint
ALTER TABLE dashboards ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY viewer_may_use ON dashboards TO planner_app
	USING (household_id = (SELECT viewer_household()) AND (visibility = 'shared' OR owner_id = (SELECT viewer_id())));
--> statement-breakpoint

-- What belongs to one item follows that item. The inner query obeys the item's own rule above.
ALTER TABLE task_tags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY follows_task ON task_tags TO planner_app
	USING (household_id = (SELECT viewer_household()) AND EXISTS (SELECT 1 FROM tasks WHERE tasks.id = task_id));
--> statement-breakpoint
ALTER TABLE event_tags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY follows_event ON event_tags TO planner_app
	USING (household_id = (SELECT viewer_household()) AND EXISTS (SELECT 1 FROM events WHERE events.id = event_id));
--> statement-breakpoint
ALTER TABLE event_dates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY follows_event ON event_dates TO planner_app
	USING (household_id = (SELECT viewer_household()) AND EXISTS (SELECT 1 FROM events WHERE events.id = event_id));
--> statement-breakpoint
ALTER TABLE note_tags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY follows_note ON note_tags TO planner_app
	USING (household_id = (SELECT viewer_household()) AND EXISTS (SELECT 1 FROM notes WHERE notes.id = note_id));
--> statement-breakpoint
ALTER TABLE dashboard_tags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY follows_dashboard ON dashboard_tags TO planner_app
	USING (household_id = (SELECT viewer_household()) AND EXISTS (SELECT 1 FROM dashboards WHERE dashboards.id = dashboard_id));
--> statement-breakpoint

-- For both people in the household. A link holds only IDs, and the next one of a repeating task takes
-- over links that the person finishing it can't see, so the app decides which links to show.
ALTER TABLE tags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY in_household ON tags TO planner_app USING (household_id = (SELECT viewer_household()));
--> statement-breakpoint
ALTER TABLE links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY in_household ON links TO planner_app USING (household_id = (SELECT viewer_household()));
--> statement-breakpoint

-- An entry about something private is for the item's owner. New ones can only be in the viewer's own name.
ALTER TABLE activity_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY viewer_may_read ON activity_log FOR SELECT TO planner_app
	USING (household_id = (SELECT viewer_household()) AND (visibility = 'shared' OR item_owner_id = (SELECT viewer_id())));
--> statement-breakpoint
CREATE POLICY viewer_may_add ON activity_log FOR INSERT TO planner_app
	WITH CHECK (household_id = (SELECT viewer_household()) AND actor_id = (SELECT viewer_id()));
--> statement-breakpoint

-- Only for the person themselves.
ALTER TABLE dashboard_pins ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY own ON dashboard_pins TO planner_app
	USING (household_id = (SELECT viewer_household()) AND user_id = (SELECT viewer_id()));
--> statement-breakpoint
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY own ON chat_messages TO planner_app
	USING (household_id = (SELECT viewer_household()) AND user_id = (SELECT viewer_id()));
--> statement-breakpoint
ALTER TABLE chat_confirmations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY own ON chat_confirmations TO planner_app
	USING (household_id = (SELECT viewer_household()) AND user_id = (SELECT viewer_id()));
--> statement-breakpoint

-- The one exception. A finished repeating task has at most one next task, even if its owner has hidden
-- that one since. This looks past the rules, but only in the viewer's household, and says only yes or no.
-- It also locks the task, so it can't be deleted or hidden until the change is saved.
CREATE FUNCTION lock_next_task(task uuid) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
	AS $$ SELECT EXISTS (
		SELECT 1 FROM (
			SELECT id FROM public.tasks
			WHERE id = task AND household_id = public.viewer_household() AND deleted_at IS NULL
			FOR UPDATE
		) AS found
	) $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION lock_next_task(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION lock_next_task(uuid) TO planner_app;

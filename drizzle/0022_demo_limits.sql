ALTER TABLE "demo_households" ADD COLUMN "visitor" text NOT NULL;--> statement-breakpoint

-- Deletes demo households whose day is over, and everything in them. It can't reach a real household,
-- because it only looks at those marked as a demo, and the app can't mark one.
CREATE FUNCTION remove_expired_demos() RETURNS integer
	LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	gone uuid[];
	people uuid[];
BEGIN
	-- The same lock as for starting one, so two clean-ups can't get in each other's way.
	PERFORM pg_advisory_xact_lock(4815002);
	gone := ARRAY(SELECT household_id FROM public.demo_households WHERE expires_at <= now() ORDER BY expires_at LIMIT 50);
	people := ARRAY(SELECT user_id FROM public.household_members WHERE household_id = ANY (gone));
	-- What points at something else goes first. Tags on items, links, pins and changed dates go with their items.
	DELETE FROM public.activity_log WHERE household_id = ANY (gone);
	DELETE FROM public.chat_confirmations WHERE household_id = ANY (gone);
	DELETE FROM public.chat_messages WHERE household_id = ANY (gone);
	DELETE FROM public.tasks WHERE household_id = ANY (gone);
	DELETE FROM public.events WHERE household_id = ANY (gone);
	DELETE FROM public.notes WHERE household_id = ANY (gone);
	DELETE FROM public.dashboards WHERE household_id = ANY (gone);
	DELETE FROM public.tags WHERE household_id = ANY (gone);
	DELETE FROM public.household_members WHERE household_id = ANY (gone);
	DELETE FROM public.users WHERE id = ANY (people); -- And their sessions.
	DELETE FROM public.households WHERE id = ANY (gone); -- And the mark that it was a demo.
	RETURN cardinality(gone);
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION remove_expired_demos() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION remove_expired_demos() TO planner_app;
--> statement-breakpoint

-- The demo stops growing at half of the 1 GB that a free database may hold.
CREATE FUNCTION demo_storage_full() RETURNS boolean LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp
	AS $$ SELECT pg_database_size(current_database()) > 500 * 1024 * 1024 $$;
--> statement-breakpoint

-- As before, and now with limits. `refused` says which one was reached, and is empty if none was.
DROP FUNCTION start_demo_household();
--> statement-breakpoint
CREATE FUNCTION start_demo_household(for_visitor text) RETURNS TABLE (refused text, household uuid, alex uuid, sam uuid)
	LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	-- One at a time, so that nobody can slip past a limit by asking many times at once.
	PERFORM pg_advisory_xact_lock(4815002);
	IF EXISTS (SELECT 1 FROM public.accounts)
		OR EXISTS (SELECT 1 FROM public.households h WHERE NOT EXISTS (SELECT 1 FROM public.demo_households d WHERE d.household_id = h.id))
	THEN
		RAISE EXCEPTION 'This database holds a real household.';
	END IF;

	PERFORM public.remove_expired_demos();
	-- Each lives for a day, so these also limit how many are made in a day.
	refused := CASE
		WHEN (SELECT count(*) FROM public.demo_households WHERE visitor = for_visitor) >= 5 THEN 'demo_visitor_limit'
		WHEN (SELECT count(*) FROM public.demo_households) >= 50 OR public.demo_storage_full() THEN 'demo_all_taken'
		WHEN (SELECT count(*) FROM public.demo_households WHERE expires_at > now() + interval '23 hours 50 minutes') >= 10 THEN 'demo_busy'
	END;
	IF refused IS NOT NULL THEN
		RETURN NEXT;
		RETURN;
	END IF;

	household := gen_random_uuid();
	alex := gen_random_uuid();
	sam := gen_random_uuid();
	INSERT INTO public.households (id, name) VALUES (household, 'Demo household');
	INSERT INTO public.demo_households (household_id, expires_at, visitor) VALUES (household, now() + interval '24 hours', for_visitor);
	-- Addresses under .invalid can never exist.
	INSERT INTO public.users (id, name, email, color) VALUES
		(alex, 'Alex', alex || '@demo.invalid', 'blue'),
		(sam, 'Sam', sam || '@demo.invalid', 'gold');
	INSERT INTO public.household_members (household_id, user_id, joined_at) VALUES
		(household, alex, now()),
		(household, sam, now() + interval '1 millisecond');
	RETURN NEXT;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION start_demo_household(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION start_demo_household(text) TO planner_app;
--> statement-breakpoint

-- How much one demo household can hold. Every change to an item adds a line to the activity log, in the
-- same transaction, so limiting that log limits everything, and refusing the line undoes the change.
-- Real households are never limited: for them this is one look at a table that is empty.
CREATE FUNCTION limit_demo_household() RETURNS trigger
	LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	held bigint;
BEGIN
	IF NOT EXISTS (SELECT 1 FROM public.demo_households WHERE household_id = NEW.household_id) THEN
		RETURN NEW;
	END IF;
	EXECUTE format('SELECT count(*) FROM public.%I WHERE household_id = $1', TG_TABLE_NAME) INTO held USING NEW.household_id;
	IF held >= TG_ARGV[0]::bigint OR public.demo_storage_full() THEN
		RAISE EXCEPTION 'This demo household is full.' USING ERRCODE = 'DEMO1';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER limit_demo_household BEFORE INSERT ON activity_log FOR EACH ROW EXECUTE FUNCTION limit_demo_household('500');
--> statement-breakpoint
CREATE TRIGGER limit_demo_household BEFORE INSERT ON tags FOR EACH ROW EXECUTE FUNCTION limit_demo_household('40');

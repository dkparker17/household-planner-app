CREATE TABLE "demo_households" (
	"household_id" uuid PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "demo_households" ADD CONSTRAINT "demo_households_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Read before anyone is signed in, like the other sign-in tables, so it has no row rules. The app may only read it.
GRANT SELECT ON demo_households TO planner_app;
--> statement-breakpoint

-- Makes a made-up household for one visitor of the public demo. It does nothing in a database that holds
-- a real one, whatever the app's settings say. This is the only way to make a demo household.
CREATE FUNCTION start_demo_household() RETURNS TABLE (household uuid, alex uuid, sam uuid)
	LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	-- One at a time. Any fixed number works, as long as nothing else in this database uses it.
	PERFORM pg_advisory_xact_lock(4815002);
	IF EXISTS (SELECT 1 FROM public.accounts)
		OR EXISTS (SELECT 1 FROM public.households h WHERE NOT EXISTS (SELECT 1 FROM public.demo_households d WHERE d.household_id = h.id))
	THEN
		RAISE EXCEPTION 'This database holds a real household.';
	END IF;

	household := gen_random_uuid();
	alex := gen_random_uuid();
	sam := gen_random_uuid();
	INSERT INTO public.households (id, name) VALUES (household, 'Demo household');
	INSERT INTO public.demo_households (household_id, expires_at) VALUES (household, now() + interval '24 hours');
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
REVOKE EXECUTE ON FUNCTION start_demo_household() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION start_demo_household() TO planner_app;

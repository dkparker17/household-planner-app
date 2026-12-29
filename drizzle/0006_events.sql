CREATE TABLE "event_tags" (
	"household_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "event_tags_event_id_tag_id_pk" PRIMARY KEY("event_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"person_id" uuid,
	"visibility" text NOT NULL,
	"title" text NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"page" text DEFAULT '' NOT NULL,
	"all_day" boolean NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"time_zone" text,
	"start_date" date,
	"end_date" date,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "events_household_id_id_unique" UNIQUE("household_id","id"),
	CONSTRAINT "events_for_other_or_both_is_shared" CHECK ("events"."visibility" = 'shared' or ("events"."person_id" is not null and "events"."person_id" = "events"."owner_id")),
	CONSTRAINT "events_visibility_known" CHECK ("events"."visibility" in ('private', 'shared')),
	CONSTRAINT "events_title_length" CHECK (btrim("events"."title") <> '' and char_length("events"."title") <= 200),
	CONSTRAINT "events_location_length" CHECK (char_length("events"."location") <= 200),
	CONSTRAINT "events_page_length" CHECK (char_length("events"."page") <= 100000),
	CONSTRAINT "events_all_day_or_timed" CHECK (case when "events"."all_day"
        then num_nonnulls("events"."start_date", "events"."end_date") = 2 and num_nonnulls("events"."starts_at", "events"."ends_at", "events"."time_zone") = 0
        else num_nonnulls("events"."start_date", "events"."end_date") = 0 and num_nonnulls("events"."starts_at", "events"."ends_at", "events"."time_zone") = 3
      end),
	CONSTRAINT "events_dates_in_order" CHECK ("events"."end_date" >= "events"."start_date"),
	CONSTRAINT "events_times_in_order" CHECK ("events"."ends_at" > "events"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "activity_log" DROP CONSTRAINT "activity_log_item_type_known";--> statement-breakpoint
ALTER TABLE "event_tags" ADD CONSTRAINT "event_tags_event_in_household" FOREIGN KEY ("household_id","event_id") REFERENCES "public"."events"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_tags" ADD CONSTRAINT "event_tags_tag_in_household" FOREIGN KEY ("household_id","tag_id") REFERENCES "public"."tags"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_owner_in_household" FOREIGN KEY ("household_id","owner_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_person_in_household" FOREIGN KEY ("household_id","person_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_tags_tag_id_idx" ON "event_tags" USING btree ("tag_id");--> statement-breakpoint
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_item_type_known" CHECK ("activity_log"."item_type" in ('task', 'event'));
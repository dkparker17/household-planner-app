CREATE TABLE "event_dates" (
	"household_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"date" date NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"changes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "event_dates_event_id_date_pk" PRIMARY KEY("event_id","date"),
	CONSTRAINT "event_dates_changes_is_object" CHECK (jsonb_typeof("event_dates"."changes") = 'object'),
	CONSTRAINT "event_dates_says_something" CHECK ("event_dates"."deleted" or "event_dates"."changes" <> '{}'::jsonb),
	CONSTRAINT "event_dates_no_visibility" CHECK (not ("event_dates"."changes" ? 'visibility'))
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "repeats" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "repeat_until" date;--> statement-breakpoint
ALTER TABLE "event_dates" ADD CONSTRAINT "event_dates_event_in_household" FOREIGN KEY ("household_id","event_id") REFERENCES "public"."events"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_repeats_known" CHECK ("events"."repeats" in ('day', 'week', 'month', 'year'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_until_needs_repeats" CHECK ("events"."repeat_until" is null or "events"."repeats" is not null);
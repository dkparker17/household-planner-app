CREATE TABLE "links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"a_type" text NOT NULL,
	"a_id" uuid NOT NULL,
	"b_type" text NOT NULL,
	"b_id" uuid NOT NULL,
	"a_task_id" uuid GENERATED ALWAYS AS (case when a_type = 'task' then a_id end) STORED,
	"a_event_id" uuid GENERATED ALWAYS AS (case when a_type = 'event' then a_id end) STORED,
	"b_task_id" uuid GENERATED ALWAYS AS (case when b_type = 'task' then b_id end) STORED,
	"b_event_id" uuid GENERATED ALWAYS AS (case when b_type = 'event' then b_id end) STORED,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "links_pair_unique" UNIQUE("a_id","b_id"),
	CONSTRAINT "links_types_known" CHECK ("links"."a_type" in ('task', 'event') and "links"."b_type" in ('task', 'event')),
	CONSTRAINT "links_ends_in_order" CHECK ("links"."a_id" < "links"."b_id")
);
--> statement-breakpoint
ALTER TABLE "activity_log" DROP CONSTRAINT "activity_log_item_type_known";--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_a_task_in_household" FOREIGN KEY ("household_id","a_task_id") REFERENCES "public"."tasks"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_a_event_in_household" FOREIGN KEY ("household_id","a_event_id") REFERENCES "public"."events"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_b_task_in_household" FOREIGN KEY ("household_id","b_task_id") REFERENCES "public"."tasks"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_b_event_in_household" FOREIGN KEY ("household_id","b_event_id") REFERENCES "public"."events"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "links_b_id_idx" ON "links" USING btree ("b_id");--> statement-breakpoint
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_item_type_known" CHECK ("activity_log"."item_type" in ('task', 'event', 'link'));
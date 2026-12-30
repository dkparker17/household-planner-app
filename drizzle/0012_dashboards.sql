CREATE TABLE "dashboard_tags" (
	"household_id" uuid NOT NULL,
	"dashboard_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "dashboard_tags_dashboard_id_tag_id_pk" PRIMARY KEY("dashboard_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "dashboards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"visibility" text NOT NULL,
	"title" text NOT NULL,
	"icon" text NOT NULL,
	"goal" text DEFAULT '' NOT NULL,
	"blocks" jsonb NOT NULL,
	"blocks_format" integer NOT NULL,
	"blocks_text" text NOT NULL,
	"parent_id" uuid,
	"shared_id" uuid GENERATED ALWAYS AS (case when visibility = 'shared' then id end) STORED,
	"shared_parent_id" uuid GENERATED ALWAYS AS (case when visibility = 'shared' then parent_id end) STORED,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "dashboards_household_id_id_unique" UNIQUE("household_id","id"),
	CONSTRAINT "dashboards_household_shared_id_unique" UNIQUE("household_id","shared_id"),
	CONSTRAINT "dashboards_not_in_itself" CHECK ("dashboards"."parent_id" <> "dashboards"."id"),
	CONSTRAINT "dashboards_visibility_known" CHECK ("dashboards"."visibility" in ('private', 'shared')),
	CONSTRAINT "dashboards_title_length" CHECK (btrim("dashboards"."title") <> '' and char_length("dashboards"."title") <= 200),
	CONSTRAINT "dashboards_icon_name" CHECK ("dashboards"."icon" ~ '^[a-z-]{1,30}$'),
	CONSTRAINT "dashboards_goal_length" CHECK (char_length("dashboards"."goal") <= 500),
	CONSTRAINT "dashboards_page_complete" CHECK (num_nonnulls("dashboards"."blocks", "dashboards"."blocks_format", "dashboards"."blocks_text") in (0, 3)),
	CONSTRAINT "dashboards_blocks_is_list" CHECK (jsonb_typeof("dashboards"."blocks") = 'array'),
	CONSTRAINT "dashboards_blocks_format_positive" CHECK ("dashboards"."blocks_format" > 0),
	CONSTRAINT "dashboards_blocks_text_length" CHECK (char_length("dashboards"."blocks_text") <= 100000)
);
--> statement-breakpoint
ALTER TABLE "activity_log" DROP CONSTRAINT "activity_log_item_type_known";--> statement-breakpoint
ALTER TABLE "links" DROP CONSTRAINT "links_types_known";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "dashboard_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "shared_dashboard_id" uuid GENERATED ALWAYS AS (case when visibility = 'shared' then dashboard_id end) STORED;--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "a_dashboard_id" uuid GENERATED ALWAYS AS (case when a_type = 'dashboard' then a_id end) STORED;--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "b_dashboard_id" uuid GENERATED ALWAYS AS (case when b_type = 'dashboard' then b_id end) STORED;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "dashboard_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "shared_dashboard_id" uuid GENERATED ALWAYS AS (case when visibility = 'shared' then dashboard_id end) STORED;--> statement-breakpoint
ALTER TABLE "dashboard_tags" ADD CONSTRAINT "dashboard_tags_dashboard_in_household" FOREIGN KEY ("household_id","dashboard_id") REFERENCES "public"."dashboards"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_tags" ADD CONSTRAINT "dashboard_tags_tag_in_household" FOREIGN KEY ("household_id","tag_id") REFERENCES "public"."tags"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboards" ADD CONSTRAINT "dashboards_owner_in_household" FOREIGN KEY ("household_id","owner_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboards" ADD CONSTRAINT "dashboards_parent_in_household" FOREIGN KEY ("household_id","parent_id") REFERENCES "public"."dashboards"("household_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboards" ADD CONSTRAINT "dashboards_shared_not_in_private" FOREIGN KEY ("household_id","shared_parent_id") REFERENCES "public"."dashboards"("household_id","shared_id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
CREATE INDEX "dashboard_tags_tag_id_idx" ON "dashboard_tags" USING btree ("tag_id");--> statement-breakpoint
CREATE INDEX "dashboards_parent_id_idx" ON "dashboards" USING btree ("parent_id");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_dashboard_in_household" FOREIGN KEY ("household_id","dashboard_id") REFERENCES "public"."dashboards"("household_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_shared_not_in_private" FOREIGN KEY ("household_id","shared_dashboard_id") REFERENCES "public"."dashboards"("household_id","shared_id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_a_dashboard_in_household" FOREIGN KEY ("household_id","a_dashboard_id") REFERENCES "public"."dashboards"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_b_dashboard_in_household" FOREIGN KEY ("household_id","b_dashboard_id") REFERENCES "public"."dashboards"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_dashboard_in_household" FOREIGN KEY ("household_id","dashboard_id") REFERENCES "public"."dashboards"("household_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_shared_not_in_private" FOREIGN KEY ("household_id","shared_dashboard_id") REFERENCES "public"."dashboards"("household_id","shared_id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
CREATE INDEX "events_dashboard_id_idx" ON "events" USING btree ("dashboard_id");--> statement-breakpoint
CREATE INDEX "tasks_dashboard_id_idx" ON "tasks" USING btree ("dashboard_id");--> statement-breakpoint
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_item_type_known" CHECK ("activity_log"."item_type" in ('task', 'event', 'note', 'dashboard', 'link'));--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_types_known" CHECK ("links"."a_type" in ('task', 'event', 'note', 'dashboard') and "links"."b_type" in ('task', 'event', 'note', 'dashboard'));
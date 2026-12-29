CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"assignee_id" uuid,
	"visibility" text NOT NULL,
	"title" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"due_date" date,
	"priority" text DEFAULT 'normal' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "tasks_assigned_to_other_is_shared" CHECK ("tasks"."visibility" = 'shared' or "tasks"."assignee_id" is null or "tasks"."assignee_id" = "tasks"."owner_id"),
	CONSTRAINT "tasks_visibility_known" CHECK ("tasks"."visibility" in ('private', 'shared')),
	CONSTRAINT "tasks_priority_known" CHECK ("tasks"."priority" in ('normal', 'high')),
	CONSTRAINT "tasks_title_length" CHECK (btrim("tasks"."title") <> '' and char_length("tasks"."title") <= 200),
	CONSTRAINT "tasks_notes_length" CHECK (char_length("tasks"."notes") <= 10000)
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_owner_in_household" FOREIGN KEY ("household_id","owner_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_in_household" FOREIGN KEY ("household_id","assignee_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_household_id_idx" ON "tasks" USING btree ("household_id");
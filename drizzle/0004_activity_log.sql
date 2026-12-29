CREATE TABLE "activity_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"source" text NOT NULL,
	"batch_id" uuid,
	"action" text NOT NULL,
	"item_type" text NOT NULL,
	"item_id" uuid NOT NULL,
	"item_owner_id" uuid NOT NULL,
	"visibility" text NOT NULL,
	"version" integer NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_log_item_version_unique" UNIQUE("item_type","item_id","version"),
	CONSTRAINT "activity_log_claude_has_batch" CHECK ("activity_log"."source" = 'user' or "activity_log"."batch_id" is not null),
	CONSTRAINT "activity_log_source_known" CHECK ("activity_log"."source" in ('user', 'claude')),
	CONSTRAINT "activity_log_visibility_known" CHECK ("activity_log"."visibility" in ('private', 'shared')),
	CONSTRAINT "activity_log_item_type_known" CHECK ("activity_log"."item_type" in ('task')),
	CONSTRAINT "activity_log_action_known" CHECK ("activity_log"."action" in ('create', 'update', 'complete', 'reopen', 'delete', 'restore', 'undo'))
);
--> statement-breakpoint
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_actor_in_household" FOREIGN KEY ("household_id","actor_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_owner_in_household" FOREIGN KEY ("household_id","item_owner_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_log_household_created_idx" ON "activity_log" USING btree ("household_id","created_at");--> statement-breakpoint
CREATE INDEX "activity_log_batch_id_idx" ON "activity_log" USING btree ("batch_id");
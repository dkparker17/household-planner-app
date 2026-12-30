ALTER TABLE "tasks" ADD COLUMN "repeats" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "repeat_interval" integer;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "repeat_day" integer;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "repeat_until" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "next_task_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_next_in_household" FOREIGN KEY ("household_id","next_task_id") REFERENCES "public"."tasks"("household_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_repeats_known" CHECK ("tasks"."repeats" in ('day', 'week', 'month', 'year'));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_repeat_rule_complete" CHECK (case when "tasks"."repeats" is null
        then num_nonnulls("tasks"."repeat_interval", "tasks"."repeat_day", "tasks"."repeat_until") = 0
        else num_nonnulls("tasks"."repeat_interval", "tasks"."due_date") = 2 and ("tasks"."repeat_day" is not null) = ("tasks"."repeats" in ('month', 'year'))
      end);--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_repeat_interval_range" CHECK ("tasks"."repeat_interval" between 1 and 99);--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_repeat_day_range" CHECK ("tasks"."repeat_day" between 1 and 31);--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_repeat_until_after_due" CHECK ("tasks"."repeat_until" >= "tasks"."due_date");
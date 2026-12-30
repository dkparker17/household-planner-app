ALTER TABLE "events" ADD COLUMN "blocks" jsonb;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "blocks_format" integer;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "blocks_text" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "blocks" jsonb;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "blocks_format" integer;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "blocks_text" text;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_page_complete" CHECK (num_nonnulls("events"."blocks", "events"."blocks_format", "events"."blocks_text") in (0, 3));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_blocks_is_list" CHECK (jsonb_typeof("events"."blocks") = 'array');--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_blocks_format_positive" CHECK ("events"."blocks_format" > 0);--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_blocks_text_length" CHECK (char_length("events"."blocks_text") <= 100000);--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_page_complete" CHECK (num_nonnulls("tasks"."blocks", "tasks"."blocks_format", "tasks"."blocks_text") in (0, 3));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_blocks_is_list" CHECK (jsonb_typeof("tasks"."blocks") = 'array');--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_blocks_format_positive" CHECK ("tasks"."blocks_format" > 0);--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_blocks_text_length" CHECK (char_length("tasks"."blocks_text") <= 100000);
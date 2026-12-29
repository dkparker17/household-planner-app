ALTER TABLE "tasks" DROP CONSTRAINT "tasks_notes_length";--> statement-breakpoint
DROP INDEX "tasks_household_id_idx";--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_household_id_id_unique" UNIQUE("household_id","id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_notes_length" CHECK (char_length("tasks"."notes") <= 100000);
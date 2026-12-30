CREATE TABLE "note_tags" (
	"household_id" uuid NOT NULL,
	"note_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "note_tags_note_id_tag_id_pk" PRIMARY KEY("note_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"visibility" text NOT NULL,
	"title" text NOT NULL,
	"blocks" jsonb NOT NULL,
	"blocks_format" integer NOT NULL,
	"blocks_text" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "notes_household_id_id_unique" UNIQUE("household_id","id"),
	CONSTRAINT "notes_visibility_known" CHECK ("notes"."visibility" in ('private', 'shared')),
	CONSTRAINT "notes_title_length" CHECK (btrim("notes"."title") <> '' and char_length("notes"."title") <= 200),
	CONSTRAINT "notes_page_complete" CHECK (num_nonnulls("notes"."blocks", "notes"."blocks_format", "notes"."blocks_text") in (0, 3)),
	CONSTRAINT "notes_blocks_is_list" CHECK (jsonb_typeof("notes"."blocks") = 'array'),
	CONSTRAINT "notes_blocks_format_positive" CHECK ("notes"."blocks_format" > 0),
	CONSTRAINT "notes_blocks_text_length" CHECK (char_length("notes"."blocks_text") <= 100000)
);
--> statement-breakpoint
ALTER TABLE "activity_log" DROP CONSTRAINT "activity_log_item_type_known";--> statement-breakpoint
ALTER TABLE "links" DROP CONSTRAINT "links_types_known";--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "a_note_id" uuid GENERATED ALWAYS AS (case when a_type = 'note' then a_id end) STORED;--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "b_note_id" uuid GENERATED ALWAYS AS (case when b_type = 'note' then b_id end) STORED;--> statement-breakpoint
ALTER TABLE "note_tags" ADD CONSTRAINT "note_tags_note_in_household" FOREIGN KEY ("household_id","note_id") REFERENCES "public"."notes"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note_tags" ADD CONSTRAINT "note_tags_tag_in_household" FOREIGN KEY ("household_id","tag_id") REFERENCES "public"."tags"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_owner_in_household" FOREIGN KEY ("household_id","owner_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "note_tags_tag_id_idx" ON "note_tags" USING btree ("tag_id");--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_a_note_in_household" FOREIGN KEY ("household_id","a_note_id") REFERENCES "public"."notes"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_b_note_in_household" FOREIGN KEY ("household_id","b_note_id") REFERENCES "public"."notes"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_item_type_known" CHECK ("activity_log"."item_type" in ('task', 'event', 'note', 'link'));--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_types_known" CHECK ("links"."a_type" in ('task', 'event', 'note') and "links"."b_type" in ('task', 'event', 'note'));
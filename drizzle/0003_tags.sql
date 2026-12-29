CREATE TABLE "tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tags_household_id_id_unique" UNIQUE("household_id","id"),
	CONSTRAINT "tags_name_length" CHECK (btrim("tags"."name") <> '' and char_length("tags"."name") <= 40),
	CONSTRAINT "tags_color_known" CHECK ("tags"."color" in ('teal', 'green', 'amber', 'coral', 'pink', 'violet', 'blue', 'gray'))
);
--> statement-breakpoint
CREATE TABLE "task_tags" (
	"household_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "task_tags_task_id_tag_id_pk" PRIMARY KEY("task_id","tag_id")
);
--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_tags" ADD CONSTRAINT "task_tags_task_in_household" FOREIGN KEY ("household_id","task_id") REFERENCES "public"."tasks"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_tags" ADD CONSTRAINT "task_tags_tag_in_household" FOREIGN KEY ("household_id","tag_id") REFERENCES "public"."tags"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tags_household_name_unique" ON "tags" USING btree ("household_id",lower("name"));--> statement-breakpoint
CREATE INDEX "task_tags_tag_id_idx" ON "task_tags" USING btree ("tag_id");
CREATE TABLE "dashboard_pins" (
	"household_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"dashboard_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dashboard_pins_user_id_dashboard_id_pk" PRIMARY KEY("user_id","dashboard_id")
);
--> statement-breakpoint
ALTER TABLE "dashboard_pins" ADD CONSTRAINT "dashboard_pins_member" FOREIGN KEY ("household_id","user_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_pins" ADD CONSTRAINT "dashboard_pins_dashboard_in_household" FOREIGN KEY ("household_id","dashboard_id") REFERENCES "public"."dashboards"("household_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dashboard_pins_dashboard_id_idx" ON "dashboard_pins" USING btree ("dashboard_id");
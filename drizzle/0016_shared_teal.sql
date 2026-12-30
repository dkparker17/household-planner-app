ALTER TABLE "tags" DROP CONSTRAINT "tags_color_known";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_color_known";--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "color" SET DEFAULT 'blue';--> statement-breakpoint
-- Teal now only means shared, so the teal and coral people become blue and gold, and the teal tag brown.
UPDATE "users" SET "color" = CASE "color" WHEN 'teal' THEN 'blue' ELSE 'gold' END;--> statement-breakpoint
UPDATE "tags" SET "color" = 'brown' WHERE "color" = 'teal';--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_color_known" CHECK ("tags"."color" in ('green', 'amber', 'coral', 'pink', 'violet', 'blue', 'brown', 'gray'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_color_known" CHECK ("users"."color" in ('blue', 'gold'));
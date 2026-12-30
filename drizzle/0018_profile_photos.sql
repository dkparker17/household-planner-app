CREATE TABLE "profile_photos" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"version" uuid NOT NULL,
	"webp" "bytea" NOT NULL,
	CONSTRAINT "profile_photos_version_unique" UNIQUE("version"),
	CONSTRAINT "profile_photos_size" CHECK (octet_length("profile_photos"."webp") between 1 and 100000)
);
--> statement-breakpoint
ALTER TABLE "profile_photos" ADD CONSTRAINT "profile_photos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
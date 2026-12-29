CREATE TABLE "chat_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"changes" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "chat_confirmations_message_unique" UNIQUE("message_id"),
	CONSTRAINT "chat_confirmations_status_known" CHECK ("chat_confirmations"."status" in ('pending', 'approved', 'declined'))
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"reply_to" uuid,
	"status" text NOT NULL,
	"problem" text,
	"model" text,
	"usage" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_user_id_id_unique" UNIQUE("user_id","id"),
	CONSTRAINT "chat_messages_reply_to_unique" UNIQUE("reply_to"),
	CONSTRAINT "chat_messages_role_known" CHECK ("chat_messages"."role" in ('user', 'assistant')),
	CONSTRAINT "chat_messages_status_known" CHECK ("chat_messages"."status" in ('working', 'done', 'failed')),
	CONSTRAINT "chat_messages_reply_has_message" CHECK (("chat_messages"."role" = 'assistant') = ("chat_messages"."reply_to" is not null))
);
--> statement-breakpoint
ALTER TABLE "chat_confirmations" ADD CONSTRAINT "chat_confirmations_user_in_household" FOREIGN KEY ("household_id","user_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_confirmations" ADD CONSTRAINT "chat_confirmations_own_message" FOREIGN KEY ("user_id","message_id") REFERENCES "public"."chat_messages"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_in_household" FOREIGN KEY ("household_id","user_id") REFERENCES "public"."household_members"("household_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_reply_to_own" FOREIGN KEY ("user_id","reply_to") REFERENCES "public"."chat_messages"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_messages_user_created_idx" ON "chat_messages" USING btree ("user_id","created_at");
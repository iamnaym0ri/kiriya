ALTER TABLE "chat_messages" ADD COLUMN "spoiler_caption" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Photos sent as a spoiler before 2026-11-30 evening hid their caption too; they keep doing so.
UPDATE "chat_messages" SET "spoiler_caption" = true WHERE "spoiler" = true AND "kind" = 'image' AND "once" = false;
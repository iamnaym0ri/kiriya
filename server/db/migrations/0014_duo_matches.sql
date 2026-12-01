CREATE TABLE "duo_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"started_by" text NOT NULL,
	"first" text NOT NULL,
	"state" jsonb NOT NULL,
	"turn" text,
	"version" integer DEFAULT 0 NOT NULL,
	"result" jsonb,
	"nudged_at" timestamp with time zone,
	"notified" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "duo_matches_game_created" ON "duo_matches" USING btree ("game","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "duo_matches_one_live" ON "duo_matches" USING btree ("game") WHERE status = 'active';
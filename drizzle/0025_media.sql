CREATE TABLE "media_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"kind" text DEFAULT 'book' NOT NULL,
	"creator" text,
	"status" text DEFAULT 'want' NOT NULL,
	"rating" integer,
	"started_at" date,
	"finished_at" date,
	"progress" integer,
	"progress_total" integer,
	"recommended_by" text,
	"url" text,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "media_items_status_idx" ON "media_items" USING btree ("status","kind");
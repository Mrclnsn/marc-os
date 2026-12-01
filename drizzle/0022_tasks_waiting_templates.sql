CREATE TABLE "task_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"area" "area" DEFAULT 'zakelijk' NOT NULL,
	"priority" integer DEFAULT 2 NOT NULL,
	"estimate_min" integer,
	"notes" text,
	"subtasks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "waiting_for" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "waiting_since" date;
CREATE TABLE "workout_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"kind" text NOT NULL,
	"title" text,
	"duration_min" integer DEFAULT 45 NOT NULL,
	"time" text,
	"status" text DEFAULT 'planned' NOT NULL,
	"notes" text,
	"schedule_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workout_schedule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"weekday" integer NOT NULL,
	"kind" text NOT NULL,
	"title" text,
	"duration_min" integer DEFAULT 45 NOT NULL,
	"time" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workout_plans" ADD CONSTRAINT "workout_plans_schedule_id_workout_schedule_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."workout_schedule"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workout_plans_date_idx" ON "workout_plans" USING btree ("date");--> statement-breakpoint
CREATE UNIQUE INDEX "workout_plans_schedule_date_uq" ON "workout_plans" USING btree ("schedule_id","date");
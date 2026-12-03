CREATE TABLE "shopping_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"for_date" date,
	"remind" boolean DEFAULT false NOT NULL,
	"reminded_at" timestamp with time zone,
	"is_default" boolean DEFAULT false NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "shopping_lists_one_default" ON "shopping_lists" USING btree ("is_default") WHERE "shopping_lists"."is_default";--> statement-breakpoint
INSERT INTO "shopping_lists" ("name", "is_default") VALUES ('Weekboodschappen', true);--> statement-breakpoint
ALTER TABLE "shopping_items" ADD COLUMN "list_id" uuid;--> statement-breakpoint
UPDATE "shopping_items" SET "list_id" = (SELECT "id" FROM "shopping_lists" WHERE "is_default" LIMIT 1);--> statement-breakpoint
ALTER TABLE "shopping_items" ALTER COLUMN "list_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "shopping_items" ADD CONSTRAINT "shopping_items_list_id_shopping_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."shopping_lists"("id") ON DELETE cascade ON UPDATE no action;

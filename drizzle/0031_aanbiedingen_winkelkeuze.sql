CREATE TABLE "grocery_offers" (
	"shop" text PRIMARY KEY NOT NULL,
	"offers" jsonb NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shopping_items" ADD COLUMN "shop" text;--> statement-breakpoint
ALTER TABLE "shopping_items" ADD COLUMN "product_link" text;--> statement-breakpoint
ALTER TABLE "shopping_items" ADD COLUMN "product_name" text;
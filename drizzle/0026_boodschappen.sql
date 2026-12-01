CREATE TABLE "grocery_catalog" (
	"shop" text PRIMARY KEY NOT NULL,
	"products" jsonb NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "grocery_choices" (
	"query" text NOT NULL,
	"shop" text NOT NULL,
	"link" text NOT NULL,
	"name" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grocery_choices_query_shop_pk" PRIMARY KEY("query","shop")
);
--> statement-breakpoint
CREATE TABLE "recipes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"servings" integer DEFAULT 2 NOT NULL,
	"ingredients" text DEFAULT '' NOT NULL,
	"method" text,
	"prep_minutes" integer,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"url" text,
	"notes" text,
	"favorite" boolean DEFAULT false NOT NULL,
	"last_cooked_at" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shopping_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"amount" text,
	"qty" integer DEFAULT 1 NOT NULL,
	"checked" boolean DEFAULT false NOT NULL,
	"recipe_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shopping_items" ADD CONSTRAINT "shopping_items_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE set null ON UPDATE no action;
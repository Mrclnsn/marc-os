CREATE TABLE "wish_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wish_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wish_id" uuid NOT NULL,
	"shop" text NOT NULL,
	"url" text NOT NULL,
	"price_cents" integer,
	"available" boolean,
	"source" text DEFAULT 'auto' NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wish_prices" (
	"offer_id" uuid NOT NULL,
	"date" date NOT NULL,
	"price_cents" integer NOT NULL,
	CONSTRAINT "wish_prices_offer_id_date_pk" PRIMARY KEY("offer_id","date")
);
--> statement-breakpoint
CREATE TABLE "wishes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"area" "area" DEFAULT 'prive' NOT NULL,
	"category_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"notes" text,
	"target_price_cents" integer,
	"ean" text,
	"image_url" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"bought_at" date,
	"bought_price_cents" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wish_offers" ADD CONSTRAINT "wish_offers_wish_id_wishes_id_fk" FOREIGN KEY ("wish_id") REFERENCES "public"."wishes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wish_prices" ADD CONSTRAINT "wish_prices_offer_id_wish_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."wish_offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wishes" ADD CONSTRAINT "wishes_category_id_wish_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."wish_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wish_offers_wish_url_idx" ON "wish_offers" USING btree ("wish_id","url");--> statement-breakpoint
CREATE INDEX "wishes_category_idx" ON "wishes" USING btree ("category_id","sort_order");
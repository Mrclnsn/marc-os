ALTER TYPE "public"."attachment_owner" ADD VALUE 'contract';--> statement-breakpoint
ALTER TYPE "public"."attachment_owner" ADD VALUE 'document';--> statement-breakpoint
CREATE TABLE "contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"provider" text,
	"kind" text DEFAULT 'subscription' NOT NULL,
	"area" "area" DEFAULT 'prive' NOT NULL,
	"amount_cents" integer DEFAULT 0 NOT NULL,
	"period" text DEFAULT 'month' NOT NULL,
	"next_date" date,
	"start_date" date,
	"end_date" date,
	"notice_days" integer DEFAULT 30 NOT NULL,
	"auto_renew" boolean DEFAULT true NOT NULL,
	"renew_months" integer DEFAULT 12 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"cancelled_at" date,
	"url" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"kind" text DEFAULT 'warranty' NOT NULL,
	"area" "area" DEFAULT 'prive' NOT NULL,
	"shop" text,
	"purchase_date" date,
	"price_cents" integer,
	"warranty_until" date,
	"expires_at" date,
	"contract_id" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contracts_status_idx" ON "contracts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "documents_kind_idx" ON "documents" USING btree ("kind");
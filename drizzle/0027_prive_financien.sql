CREATE TABLE "fin_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text DEFAULT 'firefly' NOT NULL,
	"ext_id" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"role" text,
	"balance_cents" integer DEFAULT 0 NOT NULL,
	"balance_date" date,
	"iban_tail" text,
	"active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text DEFAULT 'firefly' NOT NULL,
	"ext_id" text NOT NULL,
	"group_id" text,
	"date" date NOT NULL,
	"type" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"account_ext" text,
	"account" text,
	"to_account" text,
	"counterparty" text,
	"cents" integer NOT NULL,
	"category" text,
	"budget" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"run_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "fin_accounts_ext_idx" ON "fin_accounts" USING btree ("source","ext_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fin_tx_ext_idx" ON "fin_transactions" USING btree ("source","ext_id");--> statement-breakpoint
CREATE INDEX "fin_tx_date_idx" ON "fin_transactions" USING btree ("date");
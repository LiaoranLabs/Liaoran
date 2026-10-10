ALTER TABLE "usage_periods" ADD COLUMN "ai_purchased_credits_used" double precision DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE "credit_topups" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"checkout_session_id" text,
	"payment_intent_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"applied_cents" integer DEFAULT 0 NOT NULL,
	"paid_at" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "credit_topups_tenant_key_id_pk" PRIMARY KEY("tenant_key","id"),
	CONSTRAINT "credit_topups_amount_check" CHECK ("credit_topups"."amount_cents" between 500 and 100000)
);
--> statement-breakpoint
ALTER TABLE "credit_topups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "credit_transactions" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"topup_id" text,
	"period_id" text,
	"kind" text NOT NULL,
	"amount" numeric(20, 6) DEFAULT 0 NOT NULL,
	"balance" numeric(20, 6) DEFAULT 0 NOT NULL,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "credit_transactions_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "credit_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "credit_wallets" (
	"tenant_key" text PRIMARY KEY DEFAULT current_setting('app.tenant_key') NOT NULL,
	"balance" numeric(20, 6) DEFAULT 0 NOT NULL,
	"granted" numeric(20, 6) DEFAULT 0 NOT NULL,
	"used" numeric(20, 6) DEFAULT 0 NOT NULL,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
ALTER TABLE "credit_wallets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "credit_topups_session_idx" ON "credit_topups" USING btree ("checkout_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_topups_payment_idx" ON "credit_topups" USING btree ("payment_intent_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "credit_topups" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "credit_transactions" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "credit_wallets" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
ALTER TABLE credit_topups FORCE ROW LEVEL SECURITY;
ALTER TABLE credit_transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE credit_wallets FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON credit_topups, credit_transactions, credit_wallets TO liaoran_app;

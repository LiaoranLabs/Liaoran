CREATE TABLE "ai_models" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"pricing" jsonb NOT NULL,
	"source" text NOT NULL,
	"fetched_at" text NOT NULL,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_usage_costs" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"agent_task_id" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"cost_usd" double precision,
	"pricing" jsonb NOT NULL,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "ai_usage_costs_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "ai_usage_costs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "credit_multiplier" double precision;--> statement-breakpoint
-- Preserve the original 1x rate for all existing tasks.
-- Let the table owner backfill every tenant within the migration transaction.
ALTER TABLE "agent_tasks" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "agent_tasks" SET "credit_multiplier" = 1;--> statement-breakpoint
ALTER TABLE "agent_tasks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "deleted_at" text;--> statement-breakpoint
CREATE INDEX "ai_models_latest_idx" ON "ai_models" USING btree ("provider","model","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ai_usage_costs_agent_task_idx" ON "ai_usage_costs" USING btree ("tenant_key","agent_task_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_usage_costs" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
-- Runtime grants and forced tenant isolation are maintained alongside Drizzle DDL.
ALTER TABLE "ai_usage_costs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "ai_usage_costs" TO liaoran_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "ai_models" TO liaoran_app;

CREATE TABLE "ai_decisions" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"task_id" text NOT NULL,
	"trigger_at" text NOT NULL,
	"input_hash" text NOT NULL,
	"rules_version" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"response_model" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"action" text DEFAULT 'pending' NOT NULL,
	"answer" jsonb,
	"pricing" jsonb,
	"cost_usd" double precision,
	"credits_charged" double precision,
	"reason" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"completed_at" text,
	CONSTRAINT "ai_decisions_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "ai_decisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "usage_periods" ADD COLUMN "ai_decision_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_periods" ADD COLUMN "ai_decision_cost" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_periods" ADD COLUMN "ai_decision_marked_up_cost" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_periods" ADD COLUMN "ai_decision_credits" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_decisions_trigger_idx" ON "ai_decisions" USING btree ("tenant_key","task_id","trigger_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_decisions" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));
--> statement-breakpoint
ALTER TABLE "ai_decisions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "ai_decisions" TO liaoran_app;

--> statement-breakpoint
-- Unified AI usage costs.
ALTER TABLE "ai_usage_costs" ALTER COLUMN "agent_task_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_costs" ADD COLUMN "decision_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_usage_costs_decision_idx" ON "ai_usage_costs" USING btree ("tenant_key","decision_id");--> statement-breakpoint
ALTER TABLE "ai_usage_costs" ADD CONSTRAINT "ai_usage_costs_owner_check" CHECK (("ai_usage_costs"."agent_task_id" IS NOT NULL) <> ("ai_usage_costs"."decision_id" IS NOT NULL));

ALTER TABLE "ai_usage_costs" DROP CONSTRAINT "ai_usage_costs_owner_check";--> statement-breakpoint
ALTER TABLE "ai_usage_costs" ADD CONSTRAINT "ai_usage_costs_owner_check" CHECK (CASE WHEN "ai_usage_costs"."pricing"->>'kind' = 'sandbox' THEN "ai_usage_costs"."agent_task_id" IS NULL AND "ai_usage_costs"."decision_id" IS NULL ELSE ("ai_usage_costs"."agent_task_id" IS NOT NULL) <> ("ai_usage_costs"."decision_id" IS NOT NULL) END);
--> statement-breakpoint
GRANT UPDATE ("fetched_at") ON "ai_models" TO liaoran_app;

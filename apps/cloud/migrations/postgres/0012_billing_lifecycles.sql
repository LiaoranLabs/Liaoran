ALTER TABLE "ai_usage_costs" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DELETE FROM "ai_usage_costs" WHERE "decision_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_costs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "billing_provider_events" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "billing_provider_events" CASCADE;--> statement-breakpoint
DROP POLICY "tenant_isolation" ON "ai_decisions" CASCADE;--> statement-breakpoint
DROP TABLE "ai_decisions" CASCADE;--> statement-breakpoint
DROP POLICY "tenant_isolation" ON "credit_transactions" CASCADE;--> statement-breakpoint
DROP TABLE "credit_transactions" CASCADE;--> statement-breakpoint
ALTER TABLE "ai_usage_costs" DROP CONSTRAINT "ai_usage_costs_owner_check";--> statement-breakpoint
DROP INDEX "ai_usage_costs_decision_idx";--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD COLUMN "store" text;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD COLUMN "cancel_at_period_end" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD COLUMN "lifetime" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD COLUMN "reconciled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_entitlements" ADD COLUMN "stripe_customer_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "user_entitlements_stripe_customer_idx" ON "user_entitlements" USING btree ("stripe_customer_id");--> statement-breakpoint
ALTER TABLE "user_entitlements" DROP COLUMN "plan";--> statement-breakpoint
ALTER TABLE "ai_usage_costs" DROP COLUMN "decision_id";--> statement-breakpoint
ALTER TABLE "usage_periods" DROP COLUMN "ai_decision_count";--> statement-breakpoint
ALTER TABLE "usage_periods" DROP COLUMN "ai_decision_cost";--> statement-breakpoint
ALTER TABLE "usage_periods" DROP COLUMN "ai_decision_marked_up_cost";--> statement-breakpoint
ALTER TABLE "usage_periods" DROP COLUMN "ai_decision_credits";--> statement-breakpoint
ALTER TABLE "ai_usage_costs" ADD CONSTRAINT "ai_usage_costs_owner_check" CHECK (CASE WHEN "ai_usage_costs"."pricing"->>'kind' = 'sandbox' THEN "ai_usage_costs"."agent_task_id" IS NULL ELSE "ai_usage_costs"."agent_task_id" IS NOT NULL END);
--> statement-breakpoint
UPDATE "user_entitlements" e
SET "stripe_customer_id" = s."provider_customer_id"
FROM (
	SELECT DISTINCT ON ("user_id") "user_id", "provider_customer_id"
	FROM "billing_subscriptions"
	WHERE "provider" = 'stripe' AND "provider_customer_id" IS NOT NULL
	ORDER BY "user_id", "updated_at" DESC
) s
WHERE e."user_id" = s."user_id"
	AND NOT EXISTS (
		SELECT 1 FROM "billing_subscriptions" o
		WHERE o."provider" = 'stripe'
			AND o."provider_customer_id" = s."provider_customer_id"
			AND o."user_id" <> s."user_id"
	);
--> statement-breakpoint
DO $$
DECLARE
	subscription record;
	raw jsonb;
BEGIN
	FOR subscription IN
		SELECT "id", "raw_status_json" FROM "billing_subscriptions" WHERE "raw_status_json" IS NOT NULL
	LOOP
		BEGIN
			raw := subscription."raw_status_json"::jsonb;
		EXCEPTION WHEN others THEN
			CONTINUE;
		END;
		UPDATE "billing_subscriptions" SET
			"store" = raw #>> '{selected,subscription,store}',
			"cancel_at_period_end" = COALESCE(
				raw ->> 'cancel_at_period_end' = 'true'
					OR (jsonb_typeof(raw -> 'cancel_at') = 'number' AND COALESCE(jsonb_typeof(raw -> 'ended_at'), 'null') = 'null'),
				false
			)
		WHERE "id" = subscription."id";
	END LOOP;
END $$;

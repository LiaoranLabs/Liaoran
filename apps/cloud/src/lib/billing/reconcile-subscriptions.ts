import { ACTIVE_SUBSCRIPTION_STATUSES } from "@liaoran/shared";
import { PostgresStore } from "../../db/postgres";
import { errorMessage, log } from "../log";
import { envString } from "./config";
import { readRevenueCatServerBillingConfig } from "./revenuecat-config";
import { syncRevenueCatSubscriber } from "./revenuecat-webhook";
import {
  readStripeBillingConfig,
  stripeBillingEnvironment,
} from "./stripe-config";
import { syncStripeSubscriptions } from "./stripe-subscriptions";

export async function reconcileDueSubscriptions(env: Env, now = new Date()): Promise<void> {
  const stripe = envString(env, "STRIPE_SECRET_KEY") ? readStripeBillingConfig(env) : null;
  const revenueCat = envString(env, "REVENUECAT_SECRET_API_KEY") ? readRevenueCatServerBillingConfig(env) : null;
  if (!stripe && !revenueCat) return;

  const store = new PostgresStore(env.HYPERDRIVE);
  const subscriptions = await store.sql.exec<{
    provider: string;
    userId: string;
    customerId: string | null;
    environment: string;
  }>(
    `WITH due AS (
       SELECT s.id FROM billing_subscriptions s JOIN "user" u ON u.id = s.user_id
       WHERE (($1::text IS NOT NULL AND s.provider = 'stripe' AND s.environment = $1) OR ($2 AND s.provider = 'revenuecat'))
         AND u.deleted_at IS NULL AND u.deletion_requested_at IS NULL
         AND s.status = ANY($3::text[]) AND NOT s.lifetime
         AND s.current_period_end <= $4::timestamptz + interval '2 hours'
         AND (s.reconciled_at IS NULL OR s.reconciled_at <= $4::timestamptz - interval '1 hour')
       ORDER BY s.reconciled_at NULLS FIRST, s.current_period_end, s.id
       LIMIT 20 FOR UPDATE OF s SKIP LOCKED
     )
     UPDATE billing_subscriptions s SET reconciled_at = $4 FROM due WHERE s.id = due.id
     RETURNING s.provider, s.user_id AS "userId", s.provider_customer_id AS "customerId", s.environment`,
    stripe ? stripeBillingEnvironment(stripe.secretKey) : null,
    Boolean(revenueCat),
    [...ACTIVE_SUBSCRIPTION_STATUSES],
    now,
  );

  for (let offset = 0; offset < subscriptions.length; offset += 4) {
    await Promise.all(subscriptions.slice(offset, offset + 4).map(async (row) => {
      try {
        if (row.provider === "stripe" && stripe && row.customerId) {
          await syncStripeSubscriptions({
            postgres: env.HYPERDRIVE, config: stripe, userId: row.userId, customerId: row.customerId,
          });
        } else if (row.provider === "revenuecat" && revenueCat) {
          await syncRevenueCatSubscriber({
            postgres: env.HYPERDRIVE, config: revenueCat, userId: row.userId,
            eventEnvironment: row.environment,
          });
        }
      } catch (error) {
        log.warn("billing", "subscription reconciliation will retry", {
          provider: row.provider, userId: row.userId,
          error: errorMessage(error),
        });
      }
    }));
  }
}

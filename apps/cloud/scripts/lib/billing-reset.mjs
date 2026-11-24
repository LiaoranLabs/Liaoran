import pg from "pg";
import { ACTIVE_SUBSCRIPTION_STATUSES } from "../../../../packages/shared/src/billing/usage.ts";

const TENANT_TABLES = ["credit_topups", "credit_wallets"];
const ACTIVE_PAID = `status = ANY($1::text[]) AND plan <> 'free' AND (lifetime OR current_period_end > now())`;

async function clearBilling(client, commit) {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL search_path = public, pg_catalog; SET LOCAL lock_timeout = '30s'");
    const { rows: [state] } = await client.query(
      `SELECT current_database() AS database,
         count(*) FILTER (WHERE (provider = 'stripe' AND environment = 'live')
           OR (provider = 'revenuecat' AND environment = 'production' AND ${ACTIVE_PAID}))::integer AS live,
         count(*) FILTER (WHERE provider = 'revenuecat' AND ${ACTIVE_PAID})::integer AS "storeSubscriptions",
         coalesce(array_agg(provider_subscription_id ORDER BY provider_subscription_id)
           FILTER (WHERE provider = 'stripe' AND status NOT IN ('canceled', 'incomplete_expired')), '{}') AS "stripeSubscriptions"
       FROM billing_subscriptions`,
      [[...ACTIVE_SUBSCRIPTION_STATUSES]],
    );
    if (state.live)
      throw new Error(`${state.database} holds ${state.live} live subscription(s); billing data was left untouched`);

    const deleted = {
      billing_subscriptions: (await client.query(`DELETE FROM billing_subscriptions`)).rowCount,
      billing_subscription_payments: (await client.query(
        `DELETE FROM billing_subscription_payments WHERE environment NOT IN ('live', 'production')`,
      )).rowCount,
    };
    for (const table of TENANT_TABLES) {
      await client.query(`ALTER TABLE "${table}" NO FORCE ROW LEVEL SECURITY`);
      deleted[table] = (await client.query(`DELETE FROM "${table}"`)).rowCount;
      await client.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
    }
    const entitlements = (await client.query(
      `UPDATE user_entitlements SET stripe_customer_id = NULL, updated_at = now()
       WHERE stripe_customer_id IS NOT NULL`,
    )).rowCount;
    await client.query(commit ? "COMMIT" : "ROLLBACK");
    return { ...state, deleted, entitlements };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

async function cancelStripeSubscription(stripe, id) {
  const url = `${stripe.apiBaseUrl.replace(/\/+$/, "")}/v1/subscriptions/${encodeURIComponent(id)}`;
  const headers = { Authorization: `Bearer ${stripe.secretKey}` };
  const response = await stripe.fetch(url, {
    method: "DELETE",
    headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ invoice_now: "false", prorate: "false" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.ok || response.status === 404) return;
  if (response.status === 400) {
    const current = await stripe.fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    if (current.ok && (await current.json()).status === "canceled") return;
  }
  throw new Error(`Stripe could not cancel ${id} (HTTP ${response.status})`);
}

export async function resetBilling({
  connectionString,
  confirm,
  stripeSecretKey,
  stripeApiBaseUrl = "https://api.stripe.com",
  fetch = globalThis.fetch,
}) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    const preview = await clearBilling(client, false);
    const cancelsStripe = Boolean(stripeSecretKey) && preview.stripeSubscriptions.length > 0;
    if (cancelsStripe && !/^(sk|rk)_test_/.test(stripeSecretKey))
      throw new Error("STRIPE_SECRET_KEY is not a test key; billing data was left untouched");
    if (confirm !== undefined && confirm !== preview.database)
      throw new Error(`--confirm must name the target database (${preview.database})`);

    const applied = confirm !== undefined;
    if (applied && cancelsStripe) {
      const stripe = { secretKey: stripeSecretKey, apiBaseUrl: stripeApiBaseUrl, fetch };
      for (const id of preview.stripeSubscriptions) await cancelStripeSubscription(stripe, id);
    }
    const { deleted, entitlements } = applied ? await clearBilling(client, true) : preview;
    return {
      database: preview.database,
      applied,
      deleted,
      entitlements,
      stripeSubscriptions: preview.stripeSubscriptions.length,
      cancelsStripe,
      storeSubscriptions: preview.storeSubscriptions,
    };
  } finally {
    await client.end();
  }
}

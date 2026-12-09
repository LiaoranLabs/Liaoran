import {
  ACTIVE_SUBSCRIPTION_STATUSES,
  type BillingInterval,
  type BillingPlan,
  type BillingPortalRequest,
  type PaidBillingPlan,
} from "@liaoran/shared";
import { eq, sql } from "drizzle-orm";
import { createGlobalDb, type PostgresBinding } from "../../db";
import { user, userEntitlements } from "../../db/schema/global";
import { isTenantAvailable } from "../account-state";
import { errorMessage, log } from "../log";
import { envString } from "./config";
import { createDefaultFreeEntitlement } from "./entitlements";
import {
  createStripeCustomer,
  createStripePortalSession,
  createStripeSubscriptionCheckout,
  expireOpenStripeSubscriptionCheckouts,
  findStripePriceIdByLookupKey,
  findStripeScheduledProduct,
  listStripePaidInvoices,
  listStripeSubscriptions,
  readStripePriceLookupKeys,
  releaseStripeSchedule,
  StripeApiError,
  type StripeInvoice,
  type StripePortalFlow,
  type StripeSubscription,
} from "./stripe-client";
import {
  readStripeBillingConfig,
  stripeBillingEnvironment,
  stripePriceForLookupKey,
  type StripeBillingConfig,
} from "./stripe-config";
import {
  parseSubscriptionPlan,
  selectActivePaidSubscription,
} from "./subscription-state";
import {
  readBillingSubscriptions,
  saveBillingSubscriptions,
  type BillingSubscriptionPayment,
} from "./subscriptions";

export class SubscriptionCheckoutConflict extends Error {}

interface StripeAccount {
  postgres: PostgresBinding;
  config: StripeBillingConfig;
  userId: string;
}

function subscriptionPlan(
  config: StripeBillingConfig,
  subscription: StripeSubscription,
): BillingPlan {
  return (
    stripePriceForLookupKey(config, subscription.priceLookupKey)?.plan ??
    parseSubscriptionPlan(subscription.metadata.plan)
  );
}

export async function readStripeCustomerId(
  postgres: PostgresBinding,
  userId: string,
): Promise<string | null> {
  const [row] = await createGlobalDb(postgres)
    .select({ customerId: userEntitlements.stripeCustomerId })
    .from(userEntitlements)
    .where(eq(userEntitlements.userId, userId));
  return row?.customerId ?? null;
}

async function linkStripeCustomer(
  postgres: PostgresBinding,
  userId: string,
  customerId: string,
): Promise<string> {
  await createDefaultFreeEntitlement(postgres, userId);
  const [row] = await createGlobalDb(postgres)
    .update(userEntitlements)
    .set({
      stripeCustomerId: sql`coalesce(${userEntitlements.stripeCustomerId}, ${customerId})`,
    })
    .where(eq(userEntitlements.userId, userId))
    .returning({ customerId: userEntitlements.stripeCustomerId });
  return row?.customerId ?? customerId;
}

async function ensureStripeCustomer(
  input: StripeAccount & { email?: string },
): Promise<string> {
  return (
    (await readStripeCustomerId(input.postgres, input.userId)) ??
    linkStripeCustomer(
      input.postgres,
      input.userId,
      await createStripeCustomer(input.config, {
        userId: input.userId,
        email: input.email,
      }),
    )
  );
}

async function stripeInvoicePayments(
  config: StripeBillingConfig,
  subscriptions: readonly StripeSubscription[],
  invoices: readonly StripeInvoice[],
): Promise<BillingSubscriptionPayment[]> {
  const current = subscriptions.flatMap(({ priceId, priceLookupKey }) =>
    priceId && priceLookupKey ? [[priceId, priceLookupKey] as const] : [],
  );
  const known = new Map(current);
  const lookupKeys = invoices.some(
    ({ priceId, priceLookupKey }) =>
      priceId && !priceLookupKey && !known.has(priceId),
  )
    ? new Map([...(await readStripePriceLookupKeys(config)), ...current])
    : known;
  const environment = stripeBillingEnvironment(config.secretKey);
  return invoices.map((invoice) => ({
    providerTransactionId: invoice.id,
    providerProductId:
      invoice.priceLookupKey ??
      lookupKeys.get(invoice.priceId ?? "") ??
      invoice.priceId,
    periodStart: invoice.periodStart,
    periodEnd: invoice.periodEnd,
    amount: invoice.amount,
    currency: invoice.currency,
    environment,
    store: null,
    refundedAt: null,
  }));
}

export async function syncStripeSubscriptions(
  input: StripeAccount & { customerId: string },
): Promise<void> {
  const observedAt = new Date();
  const unread = (error: unknown) => {
    log.warn("billing", "Stripe invoices were not read", {
      error: errorMessage(error),
    });
    return [];
  };
  const [subscriptions, invoices] = await Promise.all([
    listStripeSubscriptions(input.config, input.customerId),
    listStripePaidInvoices(input.config, input.customerId).catch(unread),
  ]);
  const [scheduledProducts, reportedPayments] = await Promise.all([
    Promise.all(
      subscriptions.map(({ scheduleId }) =>
        scheduleId
          ? findStripeScheduledProduct(input.config, scheduleId)
          : null,
      ),
    ),
    stripeInvoicePayments(input.config, subscriptions, invoices).catch(unread),
  ]);
  const environment = stripeBillingEnvironment(input.config.secretKey);
  await saveBillingSubscriptions(
    input.postgres,
    subscriptions.map((subscription, index) => ({
      provider: "stripe",
      userId: input.userId,
      providerCustomerId: subscription.customerId,
      providerSubscriptionId: subscription.id,
      providerProductId: subscription.priceLookupKey ?? subscription.priceId,
      pendingProductId: scheduledProducts[index],
      plan: subscriptionPlan(input.config, subscription),
      status: subscription.status,
      currentPeriodStart: subscription.currentPeriodStart,
      currentPeriodEnd: subscription.currentPeriodEnd,
      environment,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      observedAt,
      rawStatusJson: JSON.stringify(subscription.raw),
    })),
    [{ provider: "stripe", userId: input.userId, observedAt, reportedPayments }],
  );
}

export async function keepStripePlan(
  input: StripeAccount & { customerId: string },
): Promise<void> {
  const subscriptions = await listStripeSubscriptions(
    input.config,
    input.customerId,
  );
  await Promise.all(
    subscriptions.map(({ scheduleId }) =>
      scheduleId ? releaseStripeSchedule(input.config, scheduleId) : null,
    ),
  );
  await syncStripeSubscriptions(input);
}

export async function syncStripeCustomer(input: {
  postgres: PostgresBinding;
  config: StripeBillingConfig;
  customerId: string;
  userIdHint: string | null;
}): Promise<void> {
  const db = createGlobalDb(input.postgres);
  const [linked] = await db
    .select({ userId: userEntitlements.userId })
    .from(userEntitlements)
    .where(eq(userEntitlements.stripeCustomerId, input.customerId));
  let userId = linked?.userId;
  if (!userId && input.userIdHint) {
    const [hinted] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, input.userIdHint));
    userId = hinted?.id;
    if (userId) await linkStripeCustomer(input.postgres, userId, input.customerId);
  }
  if (!userId) return;
  await syncStripeSubscriptions({
    postgres: input.postgres,
    config: input.config,
    userId,
    customerId: input.customerId,
  });
}

async function assertNoActiveSubscription(
  postgres: PostgresBinding,
  userId: string,
): Promise<void> {
  const subscriptions = await readBillingSubscriptions(postgres, userId);
  if (selectActivePaidSubscription(subscriptions, new Date())) {
    throw new SubscriptionCheckoutConflict("A paid subscription is already active");
  }
}

export async function startSubscriptionCheckout(
  input: StripeAccount & {
    userEmail?: string;
    plan: PaidBillingPlan;
    interval: BillingInterval;
  },
): Promise<string> {
  const { postgres, config, userId, plan, interval } = input;
  if (!(await isTenantAvailable(postgres, userId))) {
    throw new SubscriptionCheckoutConflict("This account is unavailable");
  }
  await assertNoActiveSubscription(postgres, userId);
  const priceLookupKey = config.priceLookupKeys[plan][interval];
  const priceId = await findStripePriceIdByLookupKey(config, priceLookupKey, {
    requireActiveProduct: true,
  });
  const customerId = await ensureStripeCustomer({
    postgres,
    config,
    userId,
    email: input.userEmail,
  });
  await Promise.all([
    syncStripeSubscriptions({ postgres, config, userId, customerId }),
    expireOpenStripeSubscriptionCheckouts(config, customerId),
  ]);
  await assertNoActiveSubscription(postgres, userId);
  return createStripeSubscriptionCheckout(config, {
    customerId,
    userId,
    plan,
    interval,
    priceId,
    priceLookupKey,
  });
}

async function stripePortalFlow(
  config: StripeBillingConfig,
  customerId: string,
  request: BillingPortalRequest,
): Promise<StripePortalFlow | null> {
  const [subscriptions, price] = await Promise.all([
    listStripeSubscriptions(config, customerId),
    request.flow === "update"
      ? findStripePriceIdByLookupKey(
          config,
          config.priceLookupKeys[request.plan][request.interval],
        )
      : null,
  ]);
  const [subscription, ...others] = subscriptions.filter((entry) =>
    ACTIVE_SUBSCRIPTION_STATUSES.has(entry.status),
  );
  if (!subscription || others.length > 0) return null;
  if (request.flow === "cancel") {
    return { type: "subscription_cancel", subscription: subscription.id };
  }
  if (!price || !subscription.itemId) return null;
  return {
    type: "subscription_update_confirm",
    subscription: subscription.id,
    item: subscription.itemId,
    price,
  };
}

export async function startStripePortal(
  config: StripeBillingConfig,
  customerId: string,
  request?: BillingPortalRequest,
): Promise<string> {
  const flow = request && (await stripePortalFlow(config, customerId, request));
  if (flow) {
    try {
      return await createStripePortalSession(config, customerId, flow);
    } catch (error) {
      if (!(error instanceof StripeApiError) || error.status !== 400) throw error;
      log.warn("billing", "Stripe portal flow unavailable", {
        flow: flow.type,
        reason: error.message,
      });
    }
  }
  return createStripePortalSession(config, customerId);
}

export async function closeStripeCheckouts(
  env: Env,
  userId: string,
): Promise<void> {
  const customerId = await readStripeCustomerId(env.HYPERDRIVE, userId);
  if (!customerId || !envString(env, "STRIPE_SECRET_KEY")) return;
  const config = readStripeBillingConfig(env);
  await expireOpenStripeSubscriptionCheckouts(config, customerId);
  await syncStripeSubscriptions({
    postgres: env.HYPERDRIVE,
    config,
    userId,
    customerId,
  });
}

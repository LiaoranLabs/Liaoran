import {
  parseDateOrNull,
  type BillingPlan,
  type PaidBillingPlan,
} from "@liaoran/shared";
import { z } from "zod";
import type { PostgresBinding } from "../../db";
import { PostgresStore } from "../../db/postgres";

import { errorMessage, log } from "../log";
import { BillingConfigError } from "./config";
import { addOneMonth } from "./entitlements";
import type { RevenueCatServerBillingConfig } from "./revenuecat-config";
import { fetchRevenueCatStoreState } from "./revenuecat-v2";
import { isBetterPlanSnapshot } from "./subscription-state";
import {
  saveBillingSubscriptions,
  type BillingAccountPayments,
  type BillingSubscriptionPayment,
  type BillingSubscriptionSnapshot,
} from "./subscriptions";

const REVENUECAT_LOG_TAG = "billing:revenuecat";

const RevenueCatWebhookPayloadSchema = z.object({
  api_version: z.string().min(1),
  event: z.object({
    id: z.string().min(1),
    type: z.string().min(1),
    app_user_id: z.string().nullish().catch(null),
    original_app_user_id: z.string().nullish().catch(null),
    aliases: z.array(z.string()).catch([]),
    transferred_from: z.array(z.string()).catch([]),
    transferred_to: z.array(z.string()).catch([]),
    environment: z.string().nullish().catch(null),
  }),
});

type RevenueCatWebhookPayload = z.infer<typeof RevenueCatWebhookPayloadSchema>;

interface RevenueCatEntitlement {
  expires_date?: string | null;
  grace_period_expires_date?: string | null;
  product_identifier?: string | null;
  product_plan_identifier?: string | null;
  purchase_date?: string | null;
}

interface RevenueCatSubscription {
  auto_resume_date?: string | null;
  billing_issues_detected_at?: string | null;
  expires_date?: string | null;
  grace_period_expires_date?: string | null;
  is_sandbox?: boolean | null;
  original_purchase_date?: string | null;
  ownership_type?: string | null;
  period_type?: string | null;
  price?: { amount?: number | null; currency?: string | null } | null;
  product_plan_identifier?: string | null;
  purchase_date?: string | null;
  refunded_at?: string | null;
  store?: string | null;
  store_transaction_id?: string | number | null;
  unsubscribe_detected_at?: string | null;
}

interface RevenueCatSubscriberResponse {
  request_date?: string;
  request_date_ms?: number;
  subscriber?: {
    entitlements?: Record<string, RevenueCatEntitlement>;
    management_url?: string | null;
    original_app_user_id?: string | null;
    subscriptions?: Record<string, RevenueCatSubscription>;
  };
}

interface RevenueCatPlanSnapshot {
  plan: PaidBillingPlan;
  productId: string | null;
  status: "active" | "grace";
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  lifetime: boolean;
  subscription: RevenueCatSubscription | null;
}

function debugRevenueCat(
  config: RevenueCatServerBillingConfig,
  msg: string,
  fields: Record<string, unknown>,
): void {
  if (!config.debugLogging) return;
  log.info(REVENUECAT_LOG_TAG, msg, fields);
}

function revenueCatSubscriptionSummaries(
  subscriber: RevenueCatSubscriberResponse["subscriber"],
) {
  return Object.entries(subscriber?.subscriptions ?? {}).map(
    ([productId, subscription]) => ({
      productId,
      store: subscription.store ?? null,
      isSandbox: subscription.is_sandbox ?? null,
      purchaseDate: subscription.purchase_date ?? null,
      expiresDate: subscription.expires_date ?? null,
      unsubscribeDetectedAt: subscription.unsubscribe_detected_at ?? null,
      billingIssuesDetectedAt: subscription.billing_issues_detected_at ?? null,
      refundedAt: subscription.refunded_at ?? null,
    }),
  );
}

function latestDate(dates: Array<Date | null>): Date | null {
  return dates.reduce<Date | null>((selected, candidate) => {
    if (!candidate) return selected;
    return !selected || candidate.getTime() > selected.getTime()
      ? candidate
      : selected;
  }, null);
}

function dateIsFuture(date: Date | null, now: Date): boolean {
  return date != null && date.getTime() > now.getTime();
}

function productSubscription(
  subscriber: RevenueCatSubscriberResponse["subscriber"],
  productId: string | null,
): RevenueCatSubscription | null {
  if (!productId) return null;
  return subscriber?.subscriptions?.[productId] ?? null;
}

function storeProductId(
  productId: string | null,
  planId?: string | null,
): string | null {
  return productId && planId ? `${productId}:${planId}` : productId;
}

function chooseBetterSnapshot(
  current: RevenueCatPlanSnapshot | null,
  candidate: RevenueCatPlanSnapshot,
): RevenueCatPlanSnapshot {
  return !current || isBetterPlanSnapshot(candidate, current)
    ? candidate
    : current;
}

function normalizeEnvironment(input: {
  eventEnvironment: string | null;
  subscription: RevenueCatSubscription | null;
}): string {
  if (input.subscription?.is_sandbox === true) return "sandbox";
  if (input.subscription?.is_sandbox === false) return "production";
  return input.eventEnvironment?.toLowerCase() === "sandbox"
    ? "sandbox"
    : "production";
}

function subscriberPayments(
  subscriber: RevenueCatSubscriberResponse["subscriber"],
  eventEnvironment: string | null,
): BillingSubscriptionPayment[] {
  return Object.entries(subscriber?.subscriptions ?? {}).flatMap(
    ([productId, subscription]) => {
      const transactionId = subscription.store_transaction_id;
      const periodStart = parseDateOrNull(subscription.purchase_date);
      const periodEnd = parseDateOrNull(subscription.expires_date);
      if (!transactionId || !periodStart || !periodEnd) return [];
      return [
        {
          providerTransactionId: String(transactionId),
          providerProductId: storeProductId(
            productId,
            subscription.product_plan_identifier,
          ),
          periodStart,
          periodEnd,
          amount: subscription.price?.amount ?? null,
          currency: subscription.price?.currency ?? null,
          environment: normalizeEnvironment({ eventEnvironment, subscription }),
          store: subscription.store ?? null,
          refundedAt: parseDateOrNull(subscription.refunded_at),
        },
      ];
    },
  );
}

function statusForInactiveSubscriber(
  subscriber: RevenueCatSubscriberResponse["subscriber"],
): string {
  const subscriptions = Object.values(subscriber?.subscriptions ?? {});
  if (subscriptions.some((subscription) => subscription.refunded_at)) {
    return "refunded";
  }
  if (
    subscriptions.some((subscription) => subscription.unsubscribe_detected_at)
  ) {
    return "canceled";
  }
  return "expired";
}

function logSubscriberSyncDiagnostics(input: {
  config: RevenueCatServerBillingConfig;
  userId: string;
  eventEnvironment: string | null;
  customerInfo: RevenueCatSubscriberResponse;
  selected: RevenueCatPlanSnapshot | null;
  pendingProductId: string | null;
  inactiveStatus: string;
  environment: string;
}): void {
  const subscriber = input.customerInfo.subscriber;
  const entitlementIds = Object.keys(subscriber?.entitlements ?? {});
  const subscriptionProductIds = Object.keys(subscriber?.subscriptions ?? {});
  const misconfigured =
    entitlementIds.length === 0 && subscriptionProductIds.length > 0;
  if (!input.config.debugLogging && !misconfigured) return;

  const subscriptionSummaries = revenueCatSubscriptionSummaries(subscriber);
  if (input.config.debugLogging) {
    log.info(REVENUECAT_LOG_TAG, "subscriber sync snapshot", {
      userId: input.userId,
      eventEnvironment: input.eventEnvironment,
      configuredEntitlementIds: input.config.entitlementIds,
      revenueCatOriginalAppUserId: subscriber?.original_app_user_id ?? null,
      requestDate: input.customerInfo.request_date ?? null,
      revenueCatEntitlementIds: entitlementIds,
      revenueCatSubscriptionProductIds: subscriptionProductIds,
      subscriptionSummaries,
      selectedPlan: input.selected?.plan ?? null,
      selectedProductId: input.selected?.productId ?? null,
      selectedStatus: input.selected?.status ?? null,
      pendingProductId: input.pendingProductId,
      inactiveStatus: input.inactiveStatus,
      environment: input.environment,
    });
  }
  if (misconfigured) {
    log.warn(
      REVENUECAT_LOG_TAG,
      "subscriber has subscriptions but no entitlements",
      {
        userId: input.userId,
        configuredEntitlementIds: input.config.entitlementIds,
        revenueCatSubscriptionProductIds: subscriptionProductIds,
        subscriptionSummaries,
      },
    );
  }
}

function activeSnapshotForSubscriber(input: {
  config: RevenueCatServerBillingConfig;
  subscriber: RevenueCatSubscriberResponse["subscriber"];
  now: Date;
}): RevenueCatPlanSnapshot | null {
  const entries = Object.entries(input.subscriber?.entitlements ?? {});
  return entries.reduce<RevenueCatPlanSnapshot | null>(
    (selected, [entitlementId, entitlement]) => {
      const plan =
        input.config.entitlementIds.pro === entitlementId
          ? "pro"
          : input.config.entitlementIds.max === entitlementId
            ? "max"
            : null;
      if (!plan) return selected;

      const expiresAt = parseDateOrNull(entitlement.expires_date);
      const graceExpiresAt = parseDateOrNull(
        entitlement.grace_period_expires_date,
      );
      const activeUntil = latestDate([expiresAt, graceExpiresAt]);
      const lifetime = entitlement.expires_date === null;
      const active =
        lifetime ||
        dateIsFuture(expiresAt, input.now) ||
        dateIsFuture(graceExpiresAt, input.now);
      if (!active) return selected;

      const productId = entitlement.product_identifier ?? null;
      const subscription = productSubscription(input.subscriber, productId);
      const currentPeriodStart =
        parseDateOrNull(subscription?.purchase_date) ??
        parseDateOrNull(entitlement.purchase_date) ??
        input.now;
      const currentPeriodEnd = activeUntil ?? addOneMonth(currentPeriodStart);
      const status =
        graceExpiresAt &&
        dateIsFuture(graceExpiresAt, input.now) &&
        expiresAt &&
        expiresAt.getTime() <= input.now.getTime()
          ? "grace"
          : "active";

      return chooseBetterSnapshot(selected, {
        plan,
        productId: storeProductId(
          productId,
          entitlement.product_plan_identifier,
        ),
        status,
        currentPeriodStart,
        currentPeriodEnd,
        lifetime,
        subscription,
      });
    },
    null,
  );
}

function userIdFromWebhook(payload: RevenueCatWebhookPayload): string | null {
  return (
    payload.event.app_user_id ||
    payload.event.original_app_user_id ||
    payload.event.aliases.find((alias) => Boolean(alias)) ||
    null
  );
}

export function constructRevenueCatWebhookEvent(
  payload: unknown,
): RevenueCatWebhookPayload {
  const result = RevenueCatWebhookPayloadSchema.safeParse(payload);
  if (!result.success) {
    throw new Error("RevenueCat webhook payload is invalid");
  }
  return result.data;
}

async function fetchRevenueCatSubscriber(input: {
  config: RevenueCatServerBillingConfig;
  appUserId: string;
  fetcher?: typeof fetch;
}): Promise<RevenueCatSubscriberResponse> {
  const fetcher = input.fetcher ?? fetch;
  const apiBaseUrl = input.config.apiBaseUrl.replace(/\/$/, "");
  const url = `${apiBaseUrl}/subscribers/${encodeURIComponent(
    input.appUserId,
  )}`;
  debugRevenueCat(input.config, "subscriber lookup request", {
    appUserId: input.appUserId,
    apiBaseUrl,
  });
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(8_000),
    headers: {
      Authorization: `Bearer ${input.config.secretApiKey}`,
    },
  });

  debugRevenueCat(input.config, "subscriber lookup response", {
    appUserId: input.appUserId,
    status: response.status,
    ok: response.ok,
  });

  if (!response.ok) {
    log.warn(REVENUECAT_LOG_TAG, "subscriber lookup failed", {
      appUserId: input.appUserId,
      status: response.status,
    });
    throw new BillingConfigError(
      `RevenueCat subscriber lookup failed with HTTP ${response.status}`,
    );
  }

  return (await response.json()) as RevenueCatSubscriberResponse;
}

interface RevenueCatSyncInput {
  postgres: PostgresBinding;
  config: RevenueCatServerBillingConfig;
  userId: string;
  eventEnvironment?: string | null;
  fetcher?: typeof fetch;
}

function dateFromMillis(value: unknown): Date | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? new Date(value)
    : null;
}

async function readRevenueCatBillingState(input: RevenueCatSyncInput): Promise<{
  snapshot: BillingSubscriptionSnapshot;
  payments: BillingAccountPayments;
} | null> {
  const [identity] = await new PostgresStore(input.postgres).sql.exec<{
    kind: string;
  }>(`SELECT kind FROM "user" WHERE id = $1`, input.userId);
  if (identity?.kind !== "person") return null;
  const requestedAt = new Date();
  const lookup = {
    config: input.config,
    appUserId: input.userId,
    fetcher: input.fetcher,
  };
  const [customerInfo, storeState] = await Promise.all([
    fetchRevenueCatSubscriber(lookup),
    fetchRevenueCatStoreState(lookup).catch((error) => {
      log.warn(REVENUECAT_LOG_TAG, "store state lookup failed", {
        userId: input.userId,
        error: errorMessage(error),
      });
      return null;
    }),
  ]);
  const observedAt = dateFromMillis(customerInfo.request_date_ms) ??
    parseDateOrNull(customerInfo.request_date) ?? requestedAt;
  const subscriber = customerInfo.subscriber;
  const eventEnvironment = input.eventEnvironment ?? null;
  const selected = activeSnapshotForSubscriber({
    config: input.config,
    subscriber,
    now: observedAt,
  });
  const inactiveStatus = statusForInactiveSubscriber(subscriber);
  const subscription = selected?.subscription ?? null;
  const currentPeriodStart = selected?.currentPeriodStart ?? observedAt;
  const currentPeriodEnd =
    selected?.currentPeriodEnd ?? addOneMonth(currentPeriodStart);
  const environment = normalizeEnvironment({ eventEnvironment, subscription });
  const pendingProductId =
    (selected &&
      storeState?.pendingProducts.find(
        (entry) => entry.environment === environment,
      )?.productId) ??
    null;
  logSubscriberSyncDiagnostics({
    config: input.config,
    userId: input.userId,
    eventEnvironment,
    customerInfo,
    selected,
    pendingProductId,
    inactiveStatus,
    environment,
  });
  return {
    snapshot: {
      provider: "revenuecat",
      userId: input.userId,
      providerCustomerId: subscriber?.original_app_user_id ?? input.userId,
      providerSubscriptionId: input.userId,
      providerProductId: selected?.productId ?? null,
      pendingProductId,
      plan: selected?.plan ?? ("free" satisfies BillingPlan),
      status: selected?.status ?? inactiveStatus,
      currentPeriodStart,
      currentPeriodEnd,
      environment,
      store: subscription?.store ?? null,
      cancelAtPeriodEnd:
        !pendingProductId && Boolean(subscription?.unsubscribe_detected_at),
      lifetime: selected?.lifetime,
      observedAt,
      rawStatusJson: JSON.stringify(customerInfo),
    },
    payments: {
      provider: "revenuecat",
      userId: input.userId,
      observedAt,
      payments: subscriberPayments(subscriber, eventEnvironment),
      reportedPayments: storeState?.payments,
    },
  };
}

export async function syncRevenueCatSubscriber(input: RevenueCatSyncInput): Promise<void> {
  const state = await readRevenueCatBillingState(input);
  if (state) {
    await saveBillingSubscriptions(input.postgres, [state.snapshot], [state.payments]);
  }
}

export async function processRevenueCatWebhookEvent(input: {
  postgres: PostgresBinding;
  config: RevenueCatServerBillingConfig;
  payload: RevenueCatWebhookPayload;
  fetcher?: typeof fetch;
}): Promise<void> {
  const { event } = input.payload;
  const userIds =
    event.type === "TRANSFER"
      ? [...event.transferred_from, ...event.transferred_to]
      : [userIdFromWebhook(input.payload)];
  const snapshots: BillingSubscriptionSnapshot[] = [];
  const payments: BillingAccountPayments[] = [];
  for (const userId of new Set(userIds)) {
    if (!userId) continue;
    const state = await readRevenueCatBillingState({
      postgres: input.postgres,
      config: input.config,
      userId,
      eventEnvironment: event.environment,
      fetcher: input.fetcher,
    });
    if (!state) continue;
    snapshots.push(state.snapshot);
    payments.push(state.payments);
  }
  await saveBillingSubscriptions(input.postgres, snapshots, payments);
}

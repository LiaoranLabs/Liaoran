import {
  parseDateOrNull,
  type BillingPlan,
  type PaidBillingPlan,
} from "@liaoran/shared";
import { z } from "zod";
import type { PostgresBinding } from "../../db";
import { PostgresStore } from "../../db/postgres";

import { log } from "../log";
import { BillingConfigError } from "./config";
import { addOneMonth } from "./entitlements";
import type { RevenueCatServerBillingConfig } from "./revenuecat-config";
import {
  hasProcessedBillingProviderEvent,
  isBetterPlanSnapshot,
  markBillingProviderEventProcessed,
  recomputeUserEntitlementFromBillingSubscriptions,
  upsertBillingSubscription,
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
    event_timestamp_ms: z.number().finite().nullish().catch(null),
  }),
});

type RevenueCatWebhookPayload = z.infer<typeof RevenueCatWebhookPayloadSchema>;

interface RevenueCatEntitlement {
  expires_date?: string | null;
  grace_period_expires_date?: string | null;
  product_identifier?: string | null;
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
  purchase_date?: string | null;
  refunded_at?: string | null;
  store?: string | null;
  store_transaction_id?: string | number | null;
  unsubscribe_detected_at?: string | null;
}

interface RevenueCatSubscriberResponse {
  request_date?: string;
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

function dateFromMillis(value: number | null | undefined): Date | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function productSubscription(
  subscriber: RevenueCatSubscriberResponse["subscriber"],
  productId: string | null,
): RevenueCatSubscription | null {
  if (!productId) return null;
  return subscriber?.subscriptions?.[productId] ?? null;
}

function chooseBetterSnapshot(
  current: RevenueCatPlanSnapshot | null,
  candidate: RevenueCatPlanSnapshot,
): RevenueCatPlanSnapshot {
  if (!current) return candidate;
  return isBetterPlanSnapshot(candidate, current) ? candidate : current;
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
      const active =
        !expiresAt ||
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
        productId,
        status,
        currentPeriodStart,
        currentPeriodEnd,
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

export async function fetchRevenueCatSubscriber(input: {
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

export async function syncRevenueCatSubscriber(input: {
  postgres: PostgresBinding;
  config: RevenueCatServerBillingConfig;
  userId: string;
  eventEnvironment?: string | null;
  now?: Date;
  fetcher?: typeof fetch;
}): Promise<void> {
  const [identity] = await new PostgresStore(input.postgres).sql.exec<{
    kind: string;
  }>(`SELECT kind FROM "user" WHERE id = $1`, input.userId);
  if (identity?.kind !== "person") return;
  const customerInfo = await fetchRevenueCatSubscriber({
    config: input.config,
    appUserId: input.userId,
    fetcher: input.fetcher,
  });
  const now =
    input.now ?? parseDateOrNull(customerInfo.request_date) ?? new Date();
  const subscriber = customerInfo.subscriber;
  const selected = activeSnapshotForSubscriber({
    config: input.config,
    subscriber,
    now,
  });
  const inactiveStatus = statusForInactiveSubscriber(subscriber);
  const subscription = selected?.subscription ?? null;
  const currentPeriodStart = selected?.currentPeriodStart ?? now;
  const currentPeriodEnd =
    selected?.currentPeriodEnd ?? addOneMonth(currentPeriodStart);
  const cancelAtPeriodEnd = Boolean(subscription?.unsubscribe_detected_at);
  const environment = normalizeEnvironment({
    eventEnvironment: input.eventEnvironment ?? null,
    subscription,
  });
  logSubscriberSyncDiagnostics({
    config: input.config,
    userId: input.userId,
    eventEnvironment: input.eventEnvironment ?? null,
    customerInfo,
    selected,
    inactiveStatus,
    environment,
  });
  const rawStatusJson = JSON.stringify({
    cancel_at_period_end: cancelAtPeriodEnd,
    customer_info: customerInfo,
    selected,
  });

  await upsertBillingSubscription({
    postgres: input.postgres,
    provider: "revenuecat",
    userId: input.userId,
    providerCustomerId: subscriber?.original_app_user_id ?? input.userId,
    providerSubscriptionId: input.userId,
    providerProductId: selected?.productId ?? null,
    plan: selected?.plan ?? ("free" satisfies BillingPlan),
    status: selected?.status ?? inactiveStatus,
    currentPeriodStart,
    currentPeriodEnd,
    environment,
    rawStatusJson,
    now,
  });
  await recomputeUserEntitlementFromBillingSubscriptions({
    postgres: input.postgres,
    userId: input.userId,
    now,
  });
}

export async function processRevenueCatWebhookEvent(input: {
  postgres: PostgresBinding;
  config: RevenueCatServerBillingConfig;
  payload: RevenueCatWebhookPayload;
  now?: Date;
  fetcher?: typeof fetch;
}): Promise<{ processed: boolean }> {
  const now =
    input.now ??
    dateFromMillis(input.payload.event.event_timestamp_ms) ??
    new Date();
  if (
    await hasProcessedBillingProviderEvent({
      postgres: input.postgres,
      provider: "revenuecat",
      eventId: input.payload.event.id,
    })
  ) {
    return { processed: false };
  }

  const userIds =
    input.payload.event.type === "TRANSFER"
      ? [
          ...input.payload.event.transferred_from,
          ...input.payload.event.transferred_to,
        ]
      : [userIdFromWebhook(input.payload)];
  for (const userId of new Set(userIds)) {
    if (!userId) continue;
    await syncRevenueCatSubscriber({
      postgres: input.postgres,
      config: input.config,
      userId,
      eventEnvironment: input.payload.event.environment,
      now,
      fetcher: input.fetcher,
    });
  }

  await markBillingProviderEventProcessed({
    postgres: input.postgres,
    provider: "revenuecat",
    eventId: input.payload.event.id,
    eventType: input.payload.event.type,
    now,
  });
  return { processed: true };
}

import type { BillingPlan } from "@liaoran/shared";
import type { PostgresBinding } from "../../db";
import { log } from "../log";
import { timingSafeEqual } from "../timing-safe-equal";
import { CreditTopupError, reconcileCreditTopup } from "./credits";
import { addOneMonth } from "./entitlements";
import {
  findStripeCreditPayment,
  normalizeStripeSubscriptionForWebhook,
  retrieveStripeSubscription,
  type StripeSubscription,
} from "./stripe-client";
import type { StripeBillingConfig } from "./stripe-config";
import { planForStripeLookupKey } from "./stripe-config";
import {
  findBillingSubscriptionUserId,
  hasProcessedBillingProviderEvent,
  markBillingProviderEventProcessed,
  recomputeUserEntitlementFromBillingSubscriptions,
  stripeBillingEnvironment,
  upsertBillingSubscription,
} from "./subscriptions";

const WEBHOOK_TOLERANCE_SECONDS = 300;

interface StripeEvent {
  id: string;
  type: string;
  data: { object: unknown; previous_attributes?: unknown };
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < hex.length; index += 2) {
    bytes[index / 2] = Number.parseInt(hex.slice(index, index + 2), 16);
  }
  return bytes;
}

async function hmacSha256(secret: string, value: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(value)),
  );
}

function parseStripeSignature(header: string): {
  timestamp: number;
  signatures: string[];
} {
  const parts = header.split(",");
  const timestamp = Number(
    parts.find((part) => part.startsWith("t="))?.slice(2),
  );
  const signatures = parts
    .filter((part) => part.startsWith("v1="))
    .map((part) => part.slice(3));

  if (!Number.isFinite(timestamp) || signatures.length === 0) {
    throw new Error("Stripe webhook signature header is invalid");
  }

  return { timestamp, signatures };
}

export async function constructStripeWebhookEvent(input: {
  payload: string;
  signatureHeader: string | null | undefined;
  secret: string;
  now?: Date;
}): Promise<StripeEvent> {
  if (!input.signatureHeader) {
    throw new Error("Stripe webhook signature header is missing");
  }

  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const { timestamp, signatures } = parseStripeSignature(input.signatureHeader);
  if (Math.abs(nowSeconds - timestamp) > WEBHOOK_TOLERANCE_SECONDS) {
    throw new Error("Stripe webhook signature timestamp is outside tolerance");
  }

  const expected = await hmacSha256(
    input.secret,
    `${timestamp}.${input.payload}`,
  );
  const matches = signatures.some((signature) => {
    const actual = hexToBytes(signature);
    return actual ? timingSafeEqual(actual, expected) : false;
  });
  if (!matches) {
    throw new Error("Stripe webhook signature verification failed");
  }

  const event = JSON.parse(input.payload) as Partial<StripeEvent>;
  if (
    typeof event.id !== "string" ||
    typeof event.type !== "string" ||
    typeof event.data !== "object" ||
    event.data == null
  ) {
    throw new Error("Stripe webhook event payload is invalid");
  }
  return event as StripeEvent;
}

function stringField(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  return typeof value === "string" && value ? value : null;
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function hasOwnField(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function numberField(
  record: Record<string, unknown>,
  key: string,
): number | null {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function subscriptionItems(value: unknown): Array<Record<string, unknown>> {
  const record = recordValue(value);
  const data = Array.isArray(record?.data) ? record.data : [];
  return data.flatMap((item) => {
    const itemRecord = recordValue(item);
    return itemRecord ? [itemRecord] : [];
  });
}

function itemKey(item: Record<string, unknown>, index: number): string {
  const id = item.id;
  return typeof id === "string" && id ? id : String(index);
}

function isSubscriptionCycleUpdate(input: {
  rawSubscription: unknown;
  previousAttributes: unknown;
}): boolean {
  const subscription = recordValue(input.rawSubscription);
  const previous = recordValue(input.previousAttributes);
  if (!previous || !hasOwnField(previous, "latest_invoice")) {
    return false;
  }

  const previousItems = subscriptionItems(previous.items);
  if (previousItems.length === 0) return true;

  const currentItems = subscriptionItems(subscription?.items);
  const currentByKey = new Map(
    currentItems.map((item, index) => [itemKey(item, index), item]),
  );

  return previousItems.every((previousItem, index) => {
    const currentItem = currentByKey.get(itemKey(previousItem, index));
    if (!currentItem) return false;

    const previousStart = numberField(previousItem, "current_period_start");
    const previousEnd = numberField(previousItem, "current_period_end");
    const currentStart = numberField(currentItem, "current_period_start");
    if (previousStart == null || previousEnd == null || currentStart == null) {
      return false;
    }

    return currentStart === previousEnd && currentStart > previousStart;
  });
}

function shouldPreserveSubscriptionUpdatedPeriod(input: {
  rawSubscription: unknown;
  previousAttributes: unknown;
}): boolean {
  return !isSubscriptionCycleUpdate(input);
}

function activePlanForSubscription(
  config: StripeBillingConfig,
  subscription: StripeSubscription,
): BillingPlan {
  const plan =
    planForStripeLookupKey(config, subscription.priceLookupKey) ??
    (subscription.metadata.plan === "pro" ||
    subscription.metadata.plan === "max"
      ? subscription.metadata.plan
      : null);
  return plan ?? "free";
}

async function upsertStripeSubscription(input: {
  postgres: PostgresBinding;
  config: StripeBillingConfig;
  userId: string;
  subscription: StripeSubscription;
  rawStatusJson?: string | null;
  preserveCurrentPeriod?: boolean;
  now: Date;
}): Promise<void> {
  const currentPeriodStart = input.subscription.currentPeriodStart ?? input.now;
  await upsertBillingSubscription({
    postgres: input.postgres,
    provider: "stripe",
    userId: input.userId,
    providerCustomerId: input.subscription.customerId,
    providerSubscriptionId: input.subscription.id,
    providerProductId:
      input.subscription.priceLookupKey ?? input.subscription.priceId,
    plan: activePlanForSubscription(input.config, input.subscription),
    status: input.subscription.status,
    currentPeriodStart,
    currentPeriodEnd:
      input.subscription.currentPeriodEnd ?? addOneMonth(currentPeriodStart),
    environment: stripeBillingEnvironment(input.config.secretKey),
    rawStatusJson: input.rawStatusJson ?? null,
    preserveCurrentPeriod: input.preserveCurrentPeriod,
    now: input.now,
  });
  await recomputeUserEntitlementFromBillingSubscriptions({
    postgres: input.postgres,
    userId: input.userId,
    now: input.now,
  });
}

async function processCreditCheckout(input: {
  postgres: PostgresBinding;
  config: StripeBillingConfig;
  session: Record<string, unknown>;
  paymentFailed?: boolean;
}): Promise<void> {
  const metadata = recordValue(input.session.metadata) ?? {};
  if (input.session.mode !== "payment" || metadata.kind !== "credits") return;
  const sessionId = stringField(input.session, "id"),
    userId = stringField(metadata, "userId"),
    topupId = stringField(metadata, "topupId");
  if (!sessionId || !userId || !topupId) return;
  try {
    await reconcileCreditTopup({
      postgres: input.postgres,
      config: input.config,
      sessionId,
      userId,
      topupId,
      paymentFailed: input.paymentFailed,
    });
  } catch (error) {
    if (!(error instanceof CreditTopupError)) throw error;
    log.warn("billing", "ignored inconsistent credit payment", {
      sessionId,
      reason: error.message,
    });
  }
}

async function processCreditAdjustment(input: {
  postgres: PostgresBinding;
  config: StripeBillingConfig;
  object: Record<string, unknown>;
}) {
  const paymentIntentId = stringField(input.object, "payment_intent");
  if (!paymentIntentId) return;
  const session = await findStripeCreditPayment(input.config, paymentIntentId);
  if (session)
    await processCreditCheckout({
      postgres: input.postgres,
      config: input.config,
      session: { ...session },
    });
}

async function processCheckoutCompleted(input: {
  postgres: PostgresBinding;
  config: StripeBillingConfig;
  session: Record<string, unknown>;
  now: Date;
}): Promise<void> {
  if (input.session.mode === "payment") {
    await processCreditCheckout(input);
    return;
  }
  if (input.session.mode !== "subscription") return;
  const userId =
    stringField(input.session, "client_reference_id") ??
    stringField(
      (input.session.metadata as Record<string, unknown>) ?? {},
      "userId",
    );
  const subscriptionId = stringField(input.session, "subscription");
  if (!userId || !subscriptionId) return;

  const subscription = await retrieveStripeSubscription(
    input.config,
    subscriptionId,
  );
  await upsertStripeSubscription({
    postgres: input.postgres,
    config: input.config,
    userId,
    subscription,
    now: input.now,
  });
}

async function processSubscriptionEvent(input: {
  postgres: PostgresBinding;
  config: StripeBillingConfig;
  eventType: string;
  rawSubscription: unknown;
  previousAttributes?: unknown;
  now: Date;
}): Promise<void> {
  const subscription = normalizeStripeSubscriptionForWebhook(
    input.rawSubscription,
  );
  const userId =
    subscription.metadata.userId ??
    (await findBillingSubscriptionUserId({
      postgres: input.postgres,
      provider: "stripe",
      providerSubscriptionId: subscription.id,
      providerCustomerId: subscription.customerId,
    }));
  if (!userId) return;

  await upsertStripeSubscription({
    postgres: input.postgres,
    config: input.config,
    userId,
    subscription,
    rawStatusJson: JSON.stringify(input.rawSubscription),
    preserveCurrentPeriod:
      input.eventType === "customer.subscription.updated"
        ? shouldPreserveSubscriptionUpdatedPeriod({
            rawSubscription: input.rawSubscription,
            previousAttributes: input.previousAttributes,
          })
        : false,
    now: input.now,
  });
}

export async function processStripeWebhookEvent(input: {
  postgres: PostgresBinding;
  config: StripeBillingConfig;
  event: StripeEvent;
  now?: Date;
}): Promise<{ processed: boolean }> {
  const now = input.now ?? new Date();
  if (
    await hasProcessedBillingProviderEvent({
      postgres: input.postgres,
      provider: "stripe",
      eventId: input.event.id,
    })
  ) {
    return { processed: false };
  }

  switch (input.event.type) {
    case "checkout.session.completed":
      await processCheckoutCompleted({
        postgres: input.postgres,
        config: input.config,
        session: input.event.data.object as Record<string, unknown>,
        now,
      });
      break;
    case "checkout.session.expired":
    case "checkout.session.async_payment_failed":
    case "checkout.session.async_payment_succeeded":
      await processCreditCheckout({
        postgres: input.postgres,
        config: input.config,
        session: input.event.data.object as Record<string, unknown>,
        paymentFailed:
          input.event.type === "checkout.session.async_payment_failed",
      });
      break;
    case "refund.created":
    case "refund.updated":
    case "refund.failed":
    case "charge.refunded":
    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed":
      await processCreditAdjustment({
        postgres: input.postgres,
        config: input.config,
        object: input.event.data.object as Record<string, unknown>,
      });
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await processSubscriptionEvent({
        postgres: input.postgres,
        config: input.config,
        eventType: input.event.type,
        rawSubscription: input.event.data.object,
        previousAttributes: input.event.data.previous_attributes,
        now,
      });
      break;
  }

  await markBillingProviderEventProcessed({
    postgres: input.postgres,
    provider: "stripe",
    eventId: input.event.id,
    eventType: input.event.type,
    now,
  });
  return { processed: true };
}

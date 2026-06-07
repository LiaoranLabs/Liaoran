import type { BillingPlan } from "@liaoran/shared";
import { addOneMonth } from "./entitlements";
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
import {
  normalizeStripeSubscriptionForWebhook,
  retrieveStripeSubscription,
  type StripeSubscription,
} from "./stripe-client";

const WEBHOOK_TOLERANCE_SECONDS = 300;

interface StripeEvent {
  id: string;
  type: string;
  data: { object: unknown };
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < hex.length; index += 2) {
    bytes[index / 2] = Number.parseInt(hex.slice(index, index + 2), 16);
  }
  return bytes;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a[index] ^ b[index];
  }
  return diff === 0;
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

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value ? value : null;
}

function activePlanForSubscription(
  config: StripeBillingConfig,
  subscription: StripeSubscription,
): BillingPlan {
  const plan =
    planForStripeLookupKey(config, subscription.priceLookupKey) ??
    (subscription.metadata.plan === "pro" || subscription.metadata.plan === "max"
      ? subscription.metadata.plan
      : null);
  return plan ?? "free";
}

async function upsertStripeSubscription(input: {
  controlDb: D1Database;
  config: StripeBillingConfig;
  userId: string;
  subscription: StripeSubscription;
  rawStatusJson?: string | null;
  now: Date;
}): Promise<void> {
  const currentPeriodStart = input.subscription.currentPeriodStart ?? input.now;
  await upsertBillingSubscription({
    controlDb: input.controlDb,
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
    now: input.now,
  });
  await recomputeUserEntitlementFromBillingSubscriptions({
    controlDb: input.controlDb,
    userId: input.userId,
    now: input.now,
  });
}

async function processCheckoutCompleted(input: {
  controlDb: D1Database;
  config: StripeBillingConfig;
  session: Record<string, unknown>;
  now: Date;
}): Promise<void> {
  if (input.session.mode !== "subscription") return;
  const userId =
    stringField(input.session, "client_reference_id") ??
    stringField((input.session.metadata as Record<string, unknown>) ?? {}, "userId");
  const subscriptionId = stringField(input.session, "subscription");
  if (!userId || !subscriptionId) return;

  const subscription = await retrieveStripeSubscription(
    input.config,
    subscriptionId,
  );
  await upsertStripeSubscription({
    controlDb: input.controlDb,
    config: input.config,
    userId,
    subscription,
    now: input.now,
  });
}

async function processSubscriptionEvent(input: {
  controlDb: D1Database;
  config: StripeBillingConfig;
  rawSubscription: unknown;
  deleted: boolean;
  now: Date;
}): Promise<void> {
  const subscription = normalizeStripeSubscriptionForWebhook(input.rawSubscription);
  const userId =
    subscription.metadata.userId ??
    (await findBillingSubscriptionUserId({
      controlDb: input.controlDb,
      provider: "stripe",
      providerSubscriptionId: subscription.id,
      providerCustomerId: subscription.customerId,
    }));
  if (!userId) return;

  await upsertStripeSubscription({
    controlDb: input.controlDb,
    config: input.config,
    userId,
    subscription,
    rawStatusJson: JSON.stringify(input.rawSubscription),
    now: input.now,
  });
}

export async function processStripeWebhookEvent(input: {
  controlDb: D1Database;
  config: StripeBillingConfig;
  event: StripeEvent;
  now?: Date;
}): Promise<{ processed: boolean }> {
  const now = input.now ?? new Date();
  if (
    await hasProcessedBillingProviderEvent({
      controlDb: input.controlDb,
      provider: "stripe",
      eventId: input.event.id,
    })
  ) {
    return { processed: false };
  }

  switch (input.event.type) {
    case "checkout.session.completed":
      await processCheckoutCompleted({
        controlDb: input.controlDb,
        config: input.config,
        session: input.event.data.object as Record<string, unknown>,
        now,
      });
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
      await processSubscriptionEvent({
        controlDb: input.controlDb,
        config: input.config,
        rawSubscription: input.event.data.object,
        deleted: false,
        now,
      });
      break;
    case "customer.subscription.deleted":
      await processSubscriptionEvent({
        controlDb: input.controlDb,
        config: input.config,
        rawSubscription: input.event.data.object,
        deleted: true,
        now,
      });
      break;
  }

  await markBillingProviderEventProcessed({
    controlDb: input.controlDb,
    provider: "stripe",
    eventId: input.event.id,
    eventType: input.event.type,
    now,
  });
  return { processed: true };
}

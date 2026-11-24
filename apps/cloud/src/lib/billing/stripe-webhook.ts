import type { PostgresBinding } from "../../db";
import { log } from "../log";
import { timingSafeEqual } from "../timing-safe-equal";
import { CreditTopupError, reconcileCreditTopup } from "./credits";
import { findStripeCreditPayment } from "./stripe-client";
import type { StripeBillingConfig } from "./stripe-config";
import { syncStripeCustomer } from "./stripe-subscriptions";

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
    throw new Error("Stripe webhook payload is not a snapshot event");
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

function recordValue(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

interface StripeWebhookInput {
  postgres: PostgresBinding;
  config: StripeBillingConfig;
}

async function processCreditCheckout(
  input: StripeWebhookInput & {
    session: Record<string, unknown>;
    paymentFailed?: boolean;
  },
): Promise<void> {
  const metadata = recordValue(input.session.metadata);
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

async function processCreditAdjustment(
  input: StripeWebhookInput & { object: Record<string, unknown> },
): Promise<void> {
  const paymentIntentId = stringField(input.object, "payment_intent");
  if (!paymentIntentId) return;
  const session = await findStripeCreditPayment(input.config, paymentIntentId);
  if (session) await processCreditCheckout({ ...input, session: { ...session } });
}

export async function processStripeWebhookEvent(
  input: StripeWebhookInput & { event: StripeEvent },
): Promise<void> {
  const { postgres, config, event } = input;
  const object = recordValue(event.data.object);
  const syncCustomer = async () => {
    const customerId = stringField(object, "customer");
    if (!customerId) return;
    await syncStripeCustomer({
      postgres,
      config,
      customerId,
      userIdHint:
        stringField(object, "client_reference_id") ??
        stringField(recordValue(object.metadata), "userId"),
    });
  };

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.expired":
    case "checkout.session.async_payment_failed":
    case "checkout.session.async_payment_succeeded":
      if (object.mode !== "subscription") {
        await processCreditCheckout({
          postgres,
          config,
          session: object,
          paymentFailed: event.type === "checkout.session.async_payment_failed",
        });
      } else if (event.type === "checkout.session.completed") {
        await syncCustomer();
      }
      break;
    case "refund.created":
    case "refund.updated":
    case "refund.failed":
    case "charge.refunded":
    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed":
      await processCreditAdjustment({ postgres, config, object });
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "invoice.paid":
      await syncCustomer();
      break;
  }
}

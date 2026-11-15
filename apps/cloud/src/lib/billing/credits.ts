import {
  BillingCreditTopupResponseSchema,
  type BillingPurchasedCredits,
} from "@liaoran/shared";
import { eq, sql } from "drizzle-orm";
import type { PostgresBinding, TenantDb } from "../../db";
import { PostgresStore } from "../../db/postgres";
import * as schema from "../../db/schema/tenant";
import {
  createStripeCreditCheckoutSession,
  retrieveStripeCreditAdjustments,
  retrieveStripeCreditPayment,
} from "./stripe-client";
import type { StripeBillingConfig } from "./stripe-config";

export class CreditTopupError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 409,
  ) {
    super(message);
  }
}

async function changeWallet(
  store: PostgresStore,
  delta: number,
  granted: number,
  kind: string,
  topupId: string,
) {
  const [wallet] = await store.sql.exec<{ balance: string }>(
    `INSERT INTO credit_wallets (balance, granted)
    VALUES ($1, $2) ON CONFLICT (tenant_key) DO UPDATE SET
    balance = credit_wallets.balance + EXCLUDED.balance,
    granted = credit_wallets.granted + EXCLUDED.granted,
    updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') RETURNING balance`,
    delta,
    granted,
  );
  await store.sql.exec(
    `INSERT INTO credit_transactions (id, topup_id, kind, amount, balance)
    VALUES ($1, $2, $3, $4, $5)`,
    crypto.randomUUID(),
    topupId,
    kind,
    delta,
    wallet.balance,
  );
}

export async function readPurchasedCreditBalance(
  db: TenantDb,
): Promise<BillingPurchasedCredits> {
  const [wallet] = await db.select().from(schema.creditWallets).limit(1);
  const balance = wallet?.balance ?? 0;
  return {
    granted: wallet?.granted ?? 0,
    used: wallet?.used ?? 0,
    remaining: Math.max(0, balance),
    debt: Math.max(0, -balance),
  };
}

/** Caller owns the tenant transaction, which also commits the AI receipt. */
export async function debitPurchasedCredits(
  db: TenantDb,
  periodId: string,
  amount: number,
): Promise<void> {
  if (amount <= 0) return;
  const [wallet] = await db
    .update(schema.creditWallets)
    .set({
      balance: sql`${schema.creditWallets.balance} - ${amount}`,
      used: sql`${schema.creditWallets.used} + ${amount}`,
      updatedAt: new Date().toISOString(),
    })
    .returning();
  if (!wallet || wallet.balance < 0)
    throw new Error("Purchased credit debit exceeds available balance");
  await db.insert(schema.creditTransactions).values({
    periodId,
    kind: "usage",
    amount: -amount,
    balance: wallet.balance,
  });
}

export async function startCreditCheckout(input: {
  db: TenantDb;
  config: StripeBillingConfig;
  amountCents: number;
  requestId: string;
  userEmail?: string;
  stripeCustomerId?: string | null;
}) {
  const { db, amountCents, requestId } = input;
  const order = await db.sqlTransaction(async () => {
    await db
      .insert(schema.creditTopups)
      .values({ id: requestId, amountCents })
      .onConflictDoNothing();
    const [order] = await db
      .select()
      .from(schema.creditTopups)
      .where(eq(schema.creditTopups.id, requestId));
    if (order.amountCents !== amountCents)
      throw new CreditTopupError(
        "Request ID already used for another amount",
        409,
      );
    if (["expired", "failed"].includes(order.status))
      throw new CreditTopupError("Checkout expired; start a new purchase", 409);
    return order;
  });
  if (order.checkoutSessionId) {
    const session = await retrieveStripeCreditPayment(
      input.config,
      order.checkoutSessionId,
    );
    if (session.status !== "open" || !session.url)
      throw new CreditTopupError("Checkout ended; start a new purchase", 409);
    return { url: session.url, topupId: requestId };
  }
  // Network retries reuse this order's Stripe idempotency key.
  const session = await createStripeCreditCheckoutSession(input.config, {
    userId: db.userId,
    amountCents,
    topupId: requestId,
    userEmail: input.userEmail,
    stripeCustomerId: input.stripeCustomerId,
  });
  await db.sqlTransaction(async () => {
    const [order] = await db
      .select()
      .from(schema.creditTopups)
      .where(eq(schema.creditTopups.id, requestId));
    if (order.checkoutSessionId && order.checkoutSessionId !== session.id)
      throw new CreditTopupError("Checkout session mismatch", 409);
    await db
      .update(schema.creditTopups)
      .set({ checkoutSessionId: session.id })
      .where(eq(schema.creditTopups.id, requestId));
  });
  return { url: session.url, topupId: requestId };
}

interface TopupRow extends Record<string, unknown> {
  id: string;
  amount_cents: number;
  checkout_session_id: string | null;
  payment_intent_id: string | null;
  applied_cents: number;
  paid_at: string | null;
  status: string;
}

/** Serialize both the Stripe snapshot and its application to avoid stale callback rollback. */
export async function reconcileCreditTopup(input: {
  postgres: PostgresBinding;
  config: StripeBillingConfig;
  userId: string;
  topupId: string;
  sessionId?: string;
  paymentFailed?: boolean;
}) {
  const store = new PostgresStore(input.postgres, input.userId, {
    allowDeletedTenant: true,
  });
  return store.transaction(async () => {
    const [order] = await store.sql.exec<TopupRow>(
      `SELECT * FROM credit_topups WHERE id = $1
      AND EXISTS (SELECT 1 FROM "user" WHERE id = $2)`,
      input.topupId,
      input.userId,
    );
    if (!order) throw new CreditTopupError("Credit purchase not found", 404);
    const sessionId = order.checkout_session_id ?? input.sessionId;
    if (!sessionId)
      return BillingCreditTopupResponseSchema.parse({
        topupId: order.id,
        amountCents: order.amount_cents,
        status: order.status,
      });
    if (input.sessionId && input.sessionId !== sessionId)
      throw new CreditTopupError("Checkout session mismatch", 409);
    // Keep provider reads inside the transaction's idle timeout, including pagination.
    const signal = AbortSignal.timeout(15_000);
    const session = await retrieveStripeCreditPayment(
      input.config,
      sessionId,
      signal,
    );
    if (
      session.id !== sessionId ||
      session.mode !== "payment" ||
      session.currency !== "usd" ||
      session.client_reference_id !== input.userId ||
      session.metadata?.userId !== input.userId ||
      session.metadata?.kind !== "credits" ||
      session.metadata?.topupId !== order.id ||
      session.amount_total !== order.amount_cents ||
      session.amount_subtotal !== order.amount_cents
    ) {
      throw new CreditTopupError(
        "Credit payment does not match its order",
        409,
      );
    }
    let appliedCents = order.applied_cents;
    let status = order.status;
    let granted = 0;
    const paid = session.payment_status === "paid";
    if (paid) {
      if (
        !session.payment_intent ||
        (order.payment_intent_id &&
          order.payment_intent_id !== session.payment_intent)
      )
        throw new CreditTopupError("Payment intent mismatch", 409);
      const adjustments = await retrieveStripeCreditAdjustments(
        input.config,
        session.payment_intent,
        signal,
      );
      const reversed = Math.min(
        order.amount_cents,
        adjustments.refundedCents + adjustments.disputedCents,
      );
      appliedCents = order.amount_cents - reversed;
      status =
        adjustments.disputedCents > 0
          ? "disputed"
          : appliedCents === 0
            ? "refunded"
            : reversed > 0
              ? "partially_refunded"
              : "paid";
      if (!order.paid_at) granted = order.amount_cents / 100;
    } else if (!order.paid_at) {
      status =
        session.status === "expired"
          ? "expired"
          : input.paymentFailed || order.status === "failed"
            ? "failed"
            : "pending";
    }
    const delta = (appliedCents - order.applied_cents) / 100;
    if (delta !== 0 || granted !== 0)
      await changeWallet(
        store,
        delta,
        granted,
        !order.paid_at ? "purchase" : delta < 0 ? "reversal" : "restoration",
        order.id,
      );
    await store.sql.exec(
      `UPDATE credit_topups SET checkout_session_id = $2,
      payment_intent_id = coalesce($3, payment_intent_id), status = $4, applied_cents = $5,
      paid_at = CASE WHEN $6 THEN coalesce(paid_at, to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ELSE paid_at END,
      updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = $1`,
      order.id,
      sessionId,
      session.payment_intent,
      status,
      appliedCents,
      paid,
    );
    return BillingCreditTopupResponseSchema.parse({
      topupId: order.id,
      amountCents: order.amount_cents,
      status,
    });
  });
}

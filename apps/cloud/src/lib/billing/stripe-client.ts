import type { BillingInterval, PaidBillingPlan } from "@liaoran/shared";
import type { StripeBillingConfig } from "./stripe-config";

export class StripeApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
    this.name = "StripeApiError";
  }
}

export interface StripeSubscription {
  id: string;
  customerId: string;
  status: string;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  priceId: string | null;
  priceLookupKey: string | null;
  metadata: Record<string, string>;
}

export interface StripeCheckoutSessionInput {
  userId: string;
  userEmail?: string;
  plan: PaidBillingPlan;
  interval: BillingInterval;
  stripeCustomerId?: string | null;
}

export interface StripeCreditCheckoutSessionInput {
  userId: string;
  userEmail?: string;
  amountCents: number;
  topupId: string;
  stripeCustomerId?: string | null;
}

type FetchLike = typeof fetch;

function stripeUrl(config: StripeBillingConfig, path: string): string {
  return `${config.apiBaseUrl.replace(/\/+$/, "")}${path}`;
}

function appendForm(
  form: URLSearchParams,
  key: string,
  value: string | number | boolean | null | undefined,
): void {
  if (value == null) return;
  form.append(key, String(value));
}

async function stripeRequest<T>(
  config: StripeBillingConfig,
  path: string,
  init: RequestInit = {},
  fetcher: FetchLike = fetch,
): Promise<T> {
  const response = await fetcher(stripeUrl(config, path), {
    ...init,
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(8_000)])
      : AbortSignal.timeout(8_000),
    headers: {
      Authorization: `Bearer ${config.secretKey}`,
      ...init.headers,
    },
  });
  const body = (await response.json().catch(() => null)) as unknown;

  if (!response.ok) {
    const message =
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof (body as { error?: { message?: unknown } }).error?.message ===
        "string"
        ? (body as { error: { message: string } }).error.message
        : `Stripe request failed with ${response.status}`;
    throw new StripeApiError(message, response.status, body);
  }

  return body as T;
}

function unixSecondsToDate(value: unknown): Date | null {
  return typeof value === "number" && Number.isFinite(value)
    ? new Date(value * 1000)
    : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function readMetadata(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value == null) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") out[key] = entry;
  }
  return out;
}

async function stripePostRedirectUrl(
  config: StripeBillingConfig,
  path: string,
  form: URLSearchParams,
  missingUrlMessage: string,
  fetcher: FetchLike,
): Promise<string> {
  const response = await stripeRequest<{ url?: unknown }>(
    config,
    path,
    {
      method: "POST",
      body: form,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
    },
    fetcher,
  );
  const url = readString(response.url);
  if (!url) throw new StripeApiError(missingUrlMessage, 502, response);
  return url;
}

function normalizeSubscription(raw: unknown): StripeSubscription {
  const record = raw as Record<string, unknown>;
  const items = record.items as
    | { data?: Array<{ id?: unknown; price?: Record<string, unknown> }> }
    | undefined;
  const item = items?.data?.[0];
  const price = item?.price;
  const id = readString(record.id);
  const customerId = readString(record.customer);
  const status = readString(record.status);

  if (!id || !customerId || !status) {
    throw new StripeApiError(
      "Stripe subscription payload is incomplete",
      502,
      raw,
    );
  }

  return {
    id,
    customerId,
    status,
    currentPeriodStart: unixSecondsToDate(record.current_period_start),
    currentPeriodEnd: unixSecondsToDate(record.current_period_end),
    priceId: readString(price?.id),
    priceLookupKey: readString(price?.lookup_key),
    metadata: readMetadata(record.metadata),
  };
}

async function findStripePriceIdByLookupKey(
  config: StripeBillingConfig,
  lookupKey: string,
  fetcher: FetchLike = fetch,
): Promise<string> {
  const params = new URLSearchParams();
  params.append("lookup_keys[]", lookupKey);
  params.append("active", "true");
  params.append("limit", "1");

  const response = await stripeRequest<{
    data?: Array<{ id?: unknown; lookup_key?: unknown }>;
  }>(config, `/v1/prices?${params.toString()}`, {}, fetcher);
  const price = response.data?.[0];
  const id = readString(price?.id);
  const key = readString(price?.lookup_key);

  if (!id || key !== lookupKey) {
    throw new StripeApiError(
      `Stripe price not found for ${lookupKey}`,
      404,
      response,
    );
  }

  return id;
}

export async function createStripeCheckoutSession(
  config: StripeBillingConfig,
  input: StripeCheckoutSessionInput,
  fetcher: FetchLike = fetch,
): Promise<string> {
  const lookupKey = config.priceLookupKeys[input.plan][input.interval];
  const priceId = await findStripePriceIdByLookupKey(
    config,
    lookupKey,
    fetcher,
  );
  const form = new URLSearchParams();
  appendForm(form, "mode", "subscription");
  appendForm(form, "client_reference_id", input.userId);
  appendForm(form, "line_items[0][price]", priceId);
  appendForm(form, "line_items[0][quantity]", 1);
  appendForm(form, "success_url", config.checkoutSuccessUrl);
  appendForm(form, "cancel_url", config.checkoutCancelUrl);
  appendForm(form, "metadata[userId]", input.userId);
  appendForm(form, "metadata[plan]", input.plan);
  appendForm(form, "metadata[interval]", input.interval);
  appendForm(form, "subscription_data[metadata][userId]", input.userId);
  appendForm(form, "subscription_data[metadata][plan]", input.plan);
  appendForm(form, "subscription_data[metadata][interval]", input.interval);
  appendForm(form, "subscription_data[metadata][priceLookupKey]", lookupKey);

  if (input.stripeCustomerId) {
    appendForm(form, "customer", input.stripeCustomerId);
  } else if (input.userEmail) {
    appendForm(form, "customer_email", input.userEmail);
  }

  return stripePostRedirectUrl(
    config,
    "/v1/checkout/sessions",
    form,
    "Stripe Checkout Session returned no URL",
    fetcher,
  );
}

export async function createStripeCreditCheckoutSession(
  config: StripeBillingConfig,
  input: StripeCreditCheckoutSessionInput,
  fetcher: FetchLike = fetch,
): Promise<{ id: string; url: string }> {
  const form = new URLSearchParams();
  appendForm(form, "mode", "payment");
  appendForm(form, "payment_method_types[0]", "card");
  appendForm(form, "adaptive_pricing[enabled]", false);
  appendForm(form, "client_reference_id", input.userId);
  appendForm(form, "line_items[0][quantity]", 1);
  appendForm(form, "line_items[0][price_data][currency]", "usd");
  appendForm(form, "line_items[0][price_data][unit_amount]", input.amountCents);
  appendForm(
    form,
    "line_items[0][price_data][product_data][name]",
    `${input.amountCents} Liaoran AI Credits`,
  );
  const success = new URL(config.creditsSuccessUrl);
  success.searchParams.set("topupId", input.topupId);
  success.searchParams.set("session_id", "{CHECKOUT_SESSION_ID}");
  appendForm(
    form,
    "success_url",
    success
      .toString()
      .replace("%7BCHECKOUT_SESSION_ID%7D", "{CHECKOUT_SESSION_ID}"),
  );
  appendForm(form, "cancel_url", config.creditsCancelUrl);
  for (const prefix of ["metadata", "payment_intent_data[metadata]"]) {
    appendForm(form, `${prefix}[userId]`, input.userId);
    appendForm(form, `${prefix}[kind]`, "credits");
    appendForm(form, `${prefix}[topupId]`, input.topupId);
  }
  if (input.stripeCustomerId)
    appendForm(form, "customer", input.stripeCustomerId);
  else if (input.userEmail) appendForm(form, "customer_email", input.userEmail);
  const response = await stripeRequest<{ id?: unknown; url?: unknown }>(
    config,
    "/v1/checkout/sessions",
    {
      method: "POST",
      body: form,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": `credits:${input.userId}:${input.topupId}`,
      },
    },
    fetcher,
  );
  const id = readString(response.id),
    url = readString(response.url);
  if (!id || !url)
    throw new StripeApiError(
      "Stripe Checkout Session returned no ID or URL",
      502,
      response,
    );
  return { id, url };
}

export interface StripeCreditPayment {
  id: string;
  url?: string | null;
  mode: string;
  status: string;
  payment_status: string;
  currency: string;
  amount_total: number;
  amount_subtotal: number;
  client_reference_id: string;
  payment_intent: string | null;
  metadata: { kind?: string; userId?: string; topupId?: string };
}

export function retrieveStripeCreditPayment(
  config: StripeBillingConfig,
  id: string,
  signal?: AbortSignal,
): Promise<StripeCreditPayment> {
  return stripeRequest(
    config,
    `/v1/checkout/sessions/${encodeURIComponent(id)}`,
    { signal },
  );
}

async function listStripePaymentObjects(
  config: StripeBillingConfig,
  resource: "refunds" | "disputes",
  paymentIntentId: string,
  signal?: AbortSignal,
) {
  const objects: Array<{ id: string; status: string; amount: number }> = [];
  const params = new URLSearchParams({
    payment_intent: paymentIntentId,
    limit: "100",
  });
  while (true) {
    const page = await stripeRequest<{
      data: typeof objects;
      has_more: boolean;
    }>(config, `/v1/${resource}?${params}`, { signal });
    if (!Array.isArray(page.data) || typeof page.has_more !== "boolean")
      throw new Error("Invalid Stripe payment adjustments");
    objects.push(...page.data);
    if (!page.has_more) return objects;
    const last = page.data.at(-1);
    if (!last?.id || last.id === params.get("starting_after"))
      throw new Error("Invalid Stripe pagination");
    params.set("starting_after", last.id);
  }
}

export async function retrieveStripeCreditAdjustments(
  config: StripeBillingConfig,
  paymentIntentId: string,
  signal?: AbortSignal,
) {
  const [refunds, disputes] = await Promise.all([
    listStripePaymentObjects(config, "refunds", paymentIntentId, signal),
    listStripePaymentObjects(config, "disputes", paymentIntentId, signal),
  ]);
  const refundedCents = refunds
    .filter((r) => r.status !== "failed" && r.status !== "canceled")
    .reduce((sum, r) => sum + r.amount, 0);
  const disputedCents = disputes
    .filter((d) =>
      ["needs_response", "under_review", "lost"].includes(d.status),
    )
    .reduce((sum, d) => sum + d.amount, 0);
  if (
    ![refundedCents, disputedCents].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  )
    throw new Error("Invalid Stripe adjustment amount");
  return { refundedCents, disputedCents };
}

export async function findStripeCreditPayment(
  config: StripeBillingConfig,
  paymentIntentId: string,
): Promise<StripeCreditPayment | null> {
  const response = await stripeRequest<{ data: StripeCreditPayment[] }>(
    config,
    `/v1/checkout/sessions?${new URLSearchParams({ payment_intent: paymentIntentId, limit: "1" })}`,
  );
  return response.data[0] ?? null;
}

export async function createStripePortalSession(
  config: StripeBillingConfig,
  stripeCustomerId: string,
  fetcher: FetchLike = fetch,
): Promise<string> {
  const form = new URLSearchParams();
  appendForm(form, "customer", stripeCustomerId);
  appendForm(form, "return_url", config.portalReturnUrl);

  return stripePostRedirectUrl(
    config,
    "/v1/billing_portal/sessions",
    form,
    "Stripe Portal Session returned no URL",
    fetcher,
  );
}

export async function retrieveStripeSubscription(
  config: StripeBillingConfig,
  subscriptionId: string,
  fetcher: FetchLike = fetch,
): Promise<StripeSubscription> {
  const params = new URLSearchParams();
  params.append("expand[]", "items.data.price");
  const response = await stripeRequest<unknown>(
    config,
    `/v1/subscriptions/${encodeURIComponent(subscriptionId)}?${params.toString()}`,
    {},
    fetcher,
  );
  return normalizeSubscription(response);
}

export function normalizeStripeSubscriptionForWebhook(
  raw: unknown,
): StripeSubscription {
  return normalizeSubscription(raw);
}

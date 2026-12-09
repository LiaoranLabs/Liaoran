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
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  itemId: string | null;
  priceId: string | null;
  priceLookupKey: string | null;
  scheduleId: string | null;
  metadata: Record<string, string>;
  raw: Record<string, unknown>;
}

export interface StripeCreditCheckoutSessionInput {
  userId: string;
  userEmail?: string;
  amountCents: number;
  topupId: string;
  stripeCustomerId?: string | null;
}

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

function formPost(form?: URLSearchParams, idempotencyKey?: string): RequestInit {
  return {
    method: "POST",
    body: form,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
  };
}

async function stripeRequest<T>(
  config: StripeBillingConfig,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(stripeUrl(config, path), {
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

const ZERO_DECIMAL_CURRENCIES = new Set(
  "bif clp djf gnf jpy kmf krw mga pyg rwf vnd vuv xaf xof xpf".split(" "),
);
const THREE_DECIMAL_CURRENCIES = new Set("bhd jod kwd omr tnd".split(" "));
const PRICE_LOOKUP_TTL_MS = 600_000;
const priceLookupKeys = new Map<
  string,
  { expiresAt: number; keys: ReadonlyMap<string, string> }
>();

export interface StripeInvoice {
  id: string;
  amount: number;
  currency: string;
  priceId: string | null;
  priceLookupKey: string | null;
  periodStart: Date;
  periodEnd: Date;
}

interface StripeInvoiceLine {
  amount?: unknown;
  period?: { start?: unknown; end?: unknown } | null;
  pricing?: { price_details?: { price?: unknown } | null } | null;
  price?: { id?: unknown; lookup_key?: unknown } | null;
}

function linePeriodEdge(
  lines: readonly StripeInvoiceLine[],
  edge: "start" | "end",
  fallback: unknown,
): Date | null {
  const values = lines
    .map((line) => line.period?.[edge])
    .filter((value): value is number => typeof value === "number");
  if (values.length === 0) return unixSecondsToDate(fallback);
  return unixSecondsToDate(
    edge === "start" ? Math.min(...values) : Math.max(...values),
  );
}

export function normalizeStripeInvoice(raw: unknown): StripeInvoice | null {
  if (typeof raw !== "object" || raw == null) return null;
  const invoice = raw as Record<string, unknown>;
  const id = readString(invoice.id);
  const currency = readString(invoice.currency);
  const paid = invoice.amount_paid;
  if (
    invoice.status !== "paid" ||
    !id ||
    !currency ||
    typeof paid !== "number" ||
    !readString(invoice.billing_reason)?.startsWith("subscription")
  ) {
    return null;
  }
  const lines =
    (invoice.lines as { data?: StripeInvoiceLine[] } | undefined)?.data ?? [];
  const charged = lines
    .filter((line) => typeof line.amount === "number" && line.amount > 0)
    .sort((a, b) => Number(b.amount) - Number(a.amount));
  const covered = charged.length > 0 ? charged : lines;
  const periodStart = linePeriodEdge(covered, "start", invoice.period_start);
  const periodEnd = linePeriodEdge(covered, "end", invoice.period_end);
  if (!periodStart || !periodEnd || periodEnd < periodStart) return null;
  const minorUnits = ZERO_DECIMAL_CURRENCIES.has(currency)
    ? 1
    : THREE_DECIMAL_CURRENCIES.has(currency)
      ? 1000
      : 100;
  const [main] = charged;
  return {
    id,
    amount: paid / minorUnits,
    currency: currency.toUpperCase(),
    priceId:
      readString(main?.pricing?.price_details?.price) ??
      readString(main?.price?.id),
    priceLookupKey: readString(main?.price?.lookup_key),
    periodStart,
    periodEnd,
  };
}

async function stripeRedirectUrl(
  config: StripeBillingConfig,
  path: string,
  form: URLSearchParams,
  missingUrlMessage: string,
): Promise<string> {
  const response = await stripeRequest<{ url?: unknown }>(
    config,
    path,
    formPost(form),
  );
  const url = readString(response.url);
  if (!url) throw new StripeApiError(missingUrlMessage, 502, response);
  return url;
}

export function normalizeStripeSubscription(raw: unknown): StripeSubscription {
  const record = raw as Record<string, unknown>;
  const items = record.items as
    | { data?: Array<{ id?: unknown; price?: Record<string, unknown>; current_period_start?: unknown; current_period_end?: unknown }> }
    | undefined;
  const item = items?.data?.[0];
  const price = item?.price;
  const id = readString(record.id);
  const customerId = readString(record.customer);
  const status = readString(record.status);
  const currentPeriodStart = unixSecondsToDate(item?.current_period_start) ?? unixSecondsToDate(record.current_period_start);
  const currentPeriodEnd = unixSecondsToDate(item?.current_period_end) ?? unixSecondsToDate(record.current_period_end);

  if (!id || !customerId || !status || !currentPeriodStart || !currentPeriodEnd || currentPeriodEnd < currentPeriodStart) {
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
    currentPeriodStart,
    currentPeriodEnd,
    cancelAtPeriodEnd:
      record.cancel_at_period_end === true ||
      (typeof record.cancel_at === "number" && record.ended_at == null),
    itemId: readString(item?.id),
    priceId: readString(price?.id),
    priceLookupKey: readString(price?.lookup_key),
    scheduleId: readString(record.schedule),
    metadata: readMetadata(record.metadata),
    raw: record,
  };
}

export async function findStripePriceIdByLookupKey(
  config: StripeBillingConfig,
  lookupKey: string,
  { requireActiveProduct = false }: { requireActiveProduct?: boolean } = {},
): Promise<string> {
  const params = new URLSearchParams();
  params.append("lookup_keys[]", lookupKey);
  params.append("active", "true");
  params.append("limit", "1");
  if (requireActiveProduct) params.append("expand[]", "data.product");

  const response = await stripeRequest<{
    data?: Array<{
      id?: unknown;
      lookup_key?: unknown;
      product?: { id?: unknown; active?: unknown } | null;
    }>;
  }>(config, `/v1/prices?${params.toString()}`);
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

  if (requireActiveProduct && price?.product?.active !== true) {
    const productId = readString(price?.product?.id);
    throw new StripeApiError(
      `Stripe price ${id} for ${lookupKey} has an unavailable product${productId ? ` (${productId})` : ""}`,
      503,
      response,
    );
  }

  return id;
}

export async function createStripeCustomer(
  config: StripeBillingConfig,
  input: { userId: string; email?: string },
): Promise<string> {
  const form = new URLSearchParams();
  appendForm(form, "metadata[userId]", input.userId);
  appendForm(form, "email", input.email);
  const response = await stripeRequest<{ id?: unknown }>(
    config,
    "/v1/customers",
    formPost(form, `customer:${input.userId}`),
  );
  const id = readString(response.id);
  if (!id) throw new StripeApiError("Stripe Customer returned no ID", 502, response);
  return id;
}

async function listStripeObjects<T extends { id: string }>(
  config: StripeBillingConfig,
  path: string,
  query: Record<string, string>,
  signal?: AbortSignal,
): Promise<T[]> {
  const objects: T[] = [];
  const params = new URLSearchParams({ ...query, limit: "100" });
  while (true) {
    const page = await stripeRequest<{ data: T[]; has_more: boolean }>(
      config,
      `${path}?${params}`,
      { signal },
    );
    if (!Array.isArray(page.data) || typeof page.has_more !== "boolean")
      throw new Error("Invalid Stripe list response");
    objects.push(...page.data);
    if (!page.has_more) return objects;
    const last = page.data.at(-1);
    if (!last?.id || last.id === params.get("starting_after"))
      throw new Error("Invalid Stripe pagination");
    params.set("starting_after", last.id);
  }
}

export async function listStripeSubscriptions(
  config: StripeBillingConfig,
  customerId: string,
): Promise<StripeSubscription[]> {
  const subscriptions = await listStripeObjects(config, "/v1/subscriptions", {
    customer: customerId,
    status: "all",
  });
  return subscriptions.map(normalizeStripeSubscription);
}

export async function listStripePaidInvoices(
  config: StripeBillingConfig,
  customerId: string,
): Promise<StripeInvoice[]> {
  const page = await stripeRequest<{ data?: unknown[] }>(
    config,
    `/v1/invoices?${new URLSearchParams({ customer: customerId, status: "paid", limit: "100" })}`,
  );
  return (page.data ?? []).flatMap(
    (invoice) => normalizeStripeInvoice(invoice) ?? [],
  );
}

export async function readStripePriceLookupKeys(
  config: StripeBillingConfig,
): Promise<ReadonlyMap<string, string>> {
  const cached = priceLookupKeys.get(config.secretKey);
  if (cached && cached.expiresAt > Date.now()) return cached.keys;
  const params = new URLSearchParams({ limit: "100" });
  for (const prices of Object.values(config.priceLookupKeys)) {
    for (const key of Object.values(prices)) params.append("lookup_keys[]", key);
  }
  const page = await stripeRequest<{
    data?: Array<{ id?: unknown; lookup_key?: unknown }>;
  }>(config, `/v1/prices?${params}`);
  const keys = new Map(
    (page.data ?? []).flatMap((price) => {
      const id = readString(price.id);
      const key = readString(price.lookup_key);
      return id && key ? [[id, key] as const] : [];
    }),
  );
  priceLookupKeys.set(config.secretKey, {
    expiresAt: Date.now() + PRICE_LOOKUP_TTL_MS,
    keys,
  });
  return keys;
}

export async function findStripeScheduledProduct(
  config: StripeBillingConfig,
  scheduleId: string,
): Promise<string | null> {
  const schedule = await stripeRequest<{
    current_phase?: { end_date?: unknown } | null;
    phases?: Array<{ start_date?: unknown; items?: Array<{ price?: unknown }> }>;
  }>(
    config,
    `/v1/subscription_schedules/${encodeURIComponent(scheduleId)}?${new URLSearchParams({ "expand[]": "phases.items.price" })}`,
  );
  const currentEnd = schedule.current_phase?.end_date;
  if (typeof currentEnd !== "number") return null;
  const next = schedule.phases?.find(
    (phase) =>
      typeof phase.start_date === "number" && phase.start_date >= currentEnd,
  );
  const price = next?.items?.[0]?.price;
  if (typeof price !== "object" || price == null) return readString(price);
  const { id, lookup_key } = price as Record<string, unknown>;
  return readString(lookup_key) ?? readString(id);
}

async function postUnlessRefused(
  config: StripeBillingConfig,
  path: string,
): Promise<void> {
  try {
    await stripeRequest(config, path, formPost());
  } catch (error) {
    if (!(error instanceof StripeApiError) || error.status !== 400) throw error;
  }
}

export function releaseStripeSchedule(
  config: StripeBillingConfig,
  scheduleId: string,
): Promise<void> {
  return postUnlessRefused(
    config,
    `/v1/subscription_schedules/${encodeURIComponent(scheduleId)}/release`,
  );
}

export async function createStripeSubscriptionCheckout(
  config: StripeBillingConfig,
  input: {
    customerId: string;
    userId: string;
    plan: PaidBillingPlan;
    interval: BillingInterval;
    priceId: string;
    priceLookupKey: string;
  },
): Promise<string> {
  const form = new URLSearchParams();
  appendForm(form, "mode", "subscription");
  appendForm(form, "customer", input.customerId);
  appendForm(form, "client_reference_id", input.userId);
  appendForm(form, "line_items[0][price]", input.priceId);
  appendForm(form, "line_items[0][quantity]", 1);
  appendForm(form, "success_url", config.checkoutSuccessUrl);
  appendForm(form, "cancel_url", config.checkoutCancelUrl);
  for (const prefix of ["metadata", "subscription_data[metadata]"]) {
    appendForm(form, `${prefix}[userId]`, input.userId);
    appendForm(form, `${prefix}[plan]`, input.plan);
    appendForm(form, `${prefix}[interval]`, input.interval);
  }
  appendForm(
    form,
    "subscription_data[metadata][priceLookupKey]",
    input.priceLookupKey,
  );

  return stripeRedirectUrl(
    config,
    "/v1/checkout/sessions",
    form,
    "Stripe Checkout Session returned no URL",
  );
}

export async function expireOpenStripeSubscriptionCheckouts(
  config: StripeBillingConfig,
  customerId: string,
): Promise<void> {
  const sessions = await listStripeObjects<{ id: string; mode?: unknown }>(
    config,
    "/v1/checkout/sessions",
    { customer: customerId, status: "open" },
  );
  for (const session of sessions) {
    if (session.mode !== "subscription") continue;
    await postUnlessRefused(
      config,
      `/v1/checkout/sessions/${encodeURIComponent(session.id)}/expire`,
    );
  }
}

export async function createStripeCreditCheckoutSession(
  config: StripeBillingConfig,
  input: StripeCreditCheckoutSessionInput,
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
    formPost(form, `credits:${input.userId}:${input.topupId}`),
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

export async function retrieveStripeCreditAdjustments(
  config: StripeBillingConfig,
  paymentIntentId: string,
  signal?: AbortSignal,
) {
  type Adjustment = { id: string; status: string; amount: number };
  const query = { payment_intent: paymentIntentId };
  const [refunds, disputes] = await Promise.all([
    listStripeObjects<Adjustment>(config, "/v1/refunds", query, signal),
    listStripeObjects<Adjustment>(config, "/v1/disputes", query, signal),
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

export type StripePortalFlow =
  | { type: "subscription_cancel"; subscription: string }
  | {
      type: "subscription_update_confirm";
      subscription: string;
      item: string;
      price: string;
    };

export async function createStripePortalSession(
  config: StripeBillingConfig,
  stripeCustomerId: string,
  flow?: StripePortalFlow,
): Promise<string> {
  const form = new URLSearchParams();
  appendForm(form, "customer", stripeCustomerId);
  appendForm(form, "return_url", config.portalReturnUrl);
  if (flow) {
    const field = `flow_data[${flow.type}]`;
    appendForm(form, "flow_data[type]", flow.type);
    appendForm(form, `${field}[subscription]`, flow.subscription);
    if (flow.type === "subscription_update_confirm") {
      appendForm(form, `${field}[items][0][id]`, flow.item);
      appendForm(form, `${field}[items][0][price]`, flow.price);
    }
  }

  return stripeRedirectUrl(
    config,
    "/v1/billing_portal/sessions",
    form,
    "Stripe Portal Session returned no URL",
  );
}

import type { TranslationKey } from "../locales/schema.ts";
import { formatLocalDate, formatLocalDateTime } from "../util/date.ts";
import {
  BILLING_INTERVAL_LABEL_KEYS,
  PLAN_CATALOG,
  PLAN_RANK,
} from "./plan-catalog.ts";
import {
  activeBillingSubscription,
  isUnlimitedBillingQuota,
  type BillingSubscriptionSummary,
} from "./usage.ts";

function parseUTC(value: string): Date {
  if (!value.endsWith("Z") && !value.includes("+")) {
    return new Date(`${value}Z`);
  }
  return new Date(value);
}

const formatterCache = new Map<string, BillingFormatters>();

export function createBillingFormatters(
  locale?: string,
  { creditFractionDigits = 0 }: { creditFractionDigits?: number } = {},
): BillingFormatters {
  const key = `${locale ?? ""}|${creditFractionDigits}`;
  let formatters = formatterCache.get(key);
  if (!formatters) {
    formatters = buildBillingFormatters(locale, creditFractionDigits);
    formatterCache.set(key, formatters);
  }
  return formatters;
}

function buildBillingFormatters(
  locale: string | undefined,
  creditFractionDigits: number,
) {
  const integer = new Intl.NumberFormat(locale);
  const credits = new Intl.NumberFormat(locale, {
    maximumFractionDigits: creditFractionDigits,
  });
  const bytes = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const wholeBytes = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0,
  });
  const usd = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });

  return {
    integer: (value: number) => integer.format(value),
    // Stored credit amounts are USD-equivalent charges, including the markup.
    // Convert and round only for display; settlement keeps its full precision.
    credits: (value: number) => `${credits.format(value * 100)} Credits`,
    usd: (value: number) => usd.format(value),
    bytes: (value: number, unitIndex: number) =>
      (unitIndex === 0 ? wholeBytes : bytes).format(value),
    date: (value: string) => formatLocalDate(parseUTC(value)),
    dateTime: (value: string) => formatLocalDateTime(parseUTC(value)),
  };
}

export type BillingFormatters = ReturnType<typeof buildBillingFormatters>;

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"];

function scaleBytes(bytes: number): { value: number; unitIndex: number } {
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return { value, unitIndex };
}

export function formatByteSize(bytes: number): string {
  const { value, unitIndex } = scaleBytes(bytes);
  const rounded = unitIndex === 0 ? String(value) : value.toFixed(1);
  return `${rounded} ${BYTE_UNITS[unitIndex]}`;
}

export function formatBytes(
  bytes: number,
  formatters: Pick<BillingFormatters, "bytes">,
): string {
  const { value, unitIndex } = scaleBytes(bytes);
  return `${formatters.bytes(value, unitIndex)} ${BYTE_UNITS[unitIndex]}`;
}

export function formatQuotaBytes(
  bytes: number,
  formatters: Pick<BillingFormatters, "bytes">,
  unlimitedLabel: string,
): string {
  return isUnlimitedBillingQuota(bytes)
    ? unlimitedLabel
    : formatBytes(bytes, formatters);
}

export function formatPlanIncludes(
  template: string,
  usage: {
    quotas: { aiCredits: number };
    entitlement: { currentPeriodEnd: string };
  },
  formatters: Pick<BillingFormatters, "credits" | "date">,
): string {
  return template
    .replace("{credits}", formatters.credits(usage.quotas.aiCredits))
    .replace("{date}", formatters.date(usage.entitlement.currentPeriodEnd));
}

const BILLING_STORE_NAMES: Record<string, string> = {
  app_store: "App Store",
  mac_app_store: "App Store",
  play_store: "Google Play",
};

export interface SubscriptionFact {
  label: string;
  value: string;
}

export function subscriptionEndFact(
  active: BillingSubscriptionSummary,
  t: (key: TranslationKey) => string,
  formatters: Pick<BillingFormatters, "date" | "dateTime">,
  now = new Date(),
): SubscriptionFact | null {
  const ending = active.cancelAtPeriodEnd;
  if (active.lifetime || (!ending && active.status === "grace")) return null;
  const end = active.currentPeriodEnd;
  const endsToday = formatters.date(end) === formatters.date(now.toISOString());
  return {
    label: t(ending ? "billing.accessUntil" : "billing.renewsOn"),
    value: (endsToday ? formatters.dateTime : formatters.date)(end),
  };
}

export function subscriptionFacts(
  subscription: BillingSubscriptionSummary | null | undefined,
  t: (key: TranslationKey) => string,
  formatters: Pick<BillingFormatters, "date" | "dateTime">,
  now = new Date(),
): SubscriptionFact[] {
  const active = activeBillingSubscription(subscription);
  if (!active) return [];
  const facts: SubscriptionFact[] = [];
  if (active.interval) {
    facts.push({
      label: t("billing.billingCycle"),
      value: t(BILLING_INTERVAL_LABEL_KEYS[active.interval]),
    });
  }
  const end = subscriptionEndFact(active, t, formatters, now);
  if (end) facts.push(end);
  const next = active.pendingChange;
  if (next?.plan && next.interval) {
    facts.push({
      label: t("billing.afterRenewal"),
      value: `${t(PLAN_CATALOG[PLAN_RANK[next.plan]].nameKey)} · ${t(BILLING_INTERVAL_LABEL_KEYS[next.interval])}`,
    });
  }
  const provider =
    active.provider === "stripe"
      ? "Stripe"
      : BILLING_STORE_NAMES[active.providerStore ?? ""];
  if (provider) {
    facts.push({ label: t("billing.billedThrough"), value: provider });
  }
  return facts;
}

export function formatBillingPeriod(
  period: { currentPeriodStart: string; currentPeriodEnd: string },
  formatters: Pick<BillingFormatters, "date" | "dateTime">,
): { start: string; end: string } {
  const useDateTime =
    period.currentPeriodStart !== period.currentPeriodEnd &&
    formatters.date(period.currentPeriodStart) ===
      formatters.date(period.currentPeriodEnd);
  const format = useDateTime ? formatters.dateTime : formatters.date;
  return {
    start: format(period.currentPeriodStart),
    end: format(period.currentPeriodEnd),
  };
}

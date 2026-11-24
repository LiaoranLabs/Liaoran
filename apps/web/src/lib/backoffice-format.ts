import { createBillingFormatters, formatLocalDateTime } from "@liaoran/shared";

const numberFormatter = new Intl.NumberFormat();
// Settlement retains six USD decimals, equivalent to four Credit decimals.
const billingFormatters = createBillingFormatters(undefined, {
  creditFractionDigits: 4,
});

export function formatDate(value: string | null | undefined) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return formatLocalDateTime(date);
}

export function formatNumber(value: number | null | undefined) {
  if (value == null) return "-";
  return numberFormatter.format(value);
}

export function formatCredits(value: number | null | undefined) {
  if (value == null) return "-";
  return billingFormatters.credits(value);
}

export function formatUsd(value: number | null | undefined) {
  if (value == null) return "-";
  return billingFormatters.usd(value);
}

const moneyFormatters = new Map<string, Intl.NumberFormat>();

export function formatMoney(
  amount: number | null | undefined,
  currency: string | null | undefined,
) {
  if (amount == null || !currency) return "-";
  let formatter = moneyFormatters.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      currencyDisplay: "code",
    });
    moneyFormatters.set(currency, formatter);
  }
  return formatter.format(amount);
}

export function formatBytes(value: number | null | undefined) {
  if (value == null) return "-";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)} GB`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)} KB`;
  return `${value} B`;
}

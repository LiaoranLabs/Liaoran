// Display formatting for billing screens, shared by web and mobile so
// the date/currency recipes (and the same-date period heuristic that
// depends on them) cannot drift between platforms.
import { formatLocalDate, formatLocalDateTime } from "../util/date.ts";
import { isUnlimitedBillingQuota } from "./usage.ts";

function parseUTC(value: string): Date {
  if (!value.endsWith("Z") && !value.includes("+")) {
    return new Date(`${value}Z`);
  }
  return new Date(value);
}

export function createBillingFormatters(locale: string) {
  const integer = new Intl.NumberFormat(locale);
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
    usd: (value: number) => usd.format(value),
    bytes: (value: number, unitIndex: number) =>
      (unitIndex === 0 ? wholeBytes : bytes).format(value),
    date: (value: string) => formatLocalDate(parseUTC(value)),
    dateTime: (value: string) => formatLocalDateTime(parseUTC(value)),
  };
}

export type BillingFormatters = ReturnType<typeof createBillingFormatters>;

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

// Locale-free byte size for plain strings (log/error messages) where no
// Intl formatters are on hand — e.g. "202.6 MB". Use formatBytes when a
// locale-aware BillingFormatters is available (UI).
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

// Renders a quota byte count as a human size, or the given label when the
// quota is the "unlimited" sentinel.
export function formatQuotaBytes(
  bytes: number,
  formatters: Pick<BillingFormatters, "bytes">,
  unlimitedLabel: string,
): string {
  return isUnlimitedBillingQuota(bytes)
    ? unlimitedLabel
    : formatBytes(bytes, formatters);
}

// Sandbox renewals can start and end within the same displayed date —
// show times for those periods so the range doesn't render as
// zero-length, while normal multi-day periods stay date-only.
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

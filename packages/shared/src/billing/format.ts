// Display formatting for billing screens, shared by web and mobile so
// the date/currency recipes (and the same-date period heuristic that
// depends on them) cannot drift between platforms.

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
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const dateTime = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const usd = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  });

  return {
    integer: (value: number) => integer.format(value),
    usd: (value: number) => usd.format(value),
    bytes: (value: number, unitIndex: number) =>
      (unitIndex === 0 ? wholeBytes : bytes).format(value),
    date: (value: string) => date.format(parseUTC(value)),
    dateTime: (value: string) => dateTime.format(parseUTC(value)),
  };
}

export type BillingFormatters = ReturnType<typeof createBillingFormatters>;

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

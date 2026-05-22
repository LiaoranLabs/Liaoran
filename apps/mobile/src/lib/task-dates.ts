export function coerceTaskDate(
  value: Date | string | null | undefined,
): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function taskDateTime(
  value: Date | string | null | undefined,
): number | null {
  return coerceTaskDate(value)?.getTime() ?? null;
}


export function toIsoOrNull(
  value: Date | string | null | undefined,
): string | null {
  if (!value) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

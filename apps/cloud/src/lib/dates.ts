/** Coerce a Date or date-ish string into an ISO-8601 string, mapping
 *  null/undefined/empty to null. Used wherever task date columns (which
 *  may arrive as Date or string) are serialized for storage or transport. */
export function toIsoOrNull(
  value: Date | string | null | undefined,
): string | null {
  if (!value) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

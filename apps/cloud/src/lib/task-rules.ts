/**
 * Task rules — shared helpers for task workflow and relations.
 *
 * Cloud rebuild port of apps/server/src/lib/task-rules.ts. Only the
 * helpers consumed by cloud services are ported here; the rest follows
 * as call sites are migrated.
 */

export function parseTaskRelationIds(
  raw: string | null | undefined,
): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (value): value is string =>
            typeof value === "string" && value.trim().length > 0,
        )
      : [];
  } catch {
    return [];
  }
}

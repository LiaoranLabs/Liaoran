export function normalizeContext(raw: string): string | null {
  const trimmed = raw.trim().replace(/^@+/, "");
  if (!trimmed) return null;
  return `@${trimmed}`;
}

export function parseContexts(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((context): context is string => typeof context === "string")
      .map((context) => normalizeContext(context))
      .filter((context): context is string => context !== null);
  }
  if (typeof value !== "string" || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return parseContexts(parsed);
  } catch {
    return [];
  }
}

export function addContext(existing: string[], raw: string): string[] {
  const next = normalizeContext(raw);
  if (!next) return existing;
  if (existing.includes(next)) return existing;
  return [...existing, next];
}

export function removeContext(existing: string[], context: string): string[] {
  return existing.filter((c) => c !== context);
}

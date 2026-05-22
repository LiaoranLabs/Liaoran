// CSS color keywords from server-side defaults are usually too saturated for
// chip surfaces on a dark theme (e.g. "blue" = #0000FF). Map common ones to
// softer Tailwind-aligned 500-tone hexes; let any "#"-prefixed hex pass
// through unchanged. Anything else (unknown keyword) resolves to undefined and
// the caller leaves the chip uncolored.
const COLOR_KEYWORD_TO_HEX: Record<string, string> = {
  red: "#ef4444",
  orange: "#f97316",
  amber: "#f59e0b",
  yellow: "#f59e0b",
  green: "#10b981",
  cyan: "#06b6d4",
  blue: "#3b82f6",
  violet: "#8b5cf6",
  purple: "#8b5cf6",
  pink: "#ec4899",
  gray: "#64748b",
};

export function resolveChipHex(
  color: string | null | undefined,
): string | undefined {
  if (!color) return undefined;
  if (color.startsWith("#")) return color;
  return COLOR_KEYWORD_TO_HEX[color.toLowerCase()];
}

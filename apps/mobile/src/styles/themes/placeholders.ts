const DEFAULT_MUTED_PLACEHOLDER_COLOR = "#8a8f98";
const MUTED_PLACEHOLDER_ALPHA = 0.34;

function applyHexAlpha(color: string, alpha: number): string {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color);
  if (!match) return color;

  const [, r, g, b] = match;
  return `rgba(${Number.parseInt(r, 16)}, ${Number.parseInt(g, 16)}, ${Number.parseInt(b, 16)}, ${alpha})`;
}

export function getMutedPlaceholderTextColor(color?: string): string {
  return applyHexAlpha(
    color ?? DEFAULT_MUTED_PLACEHOLDER_COLOR,
    MUTED_PLACEHOLDER_ALPHA,
  );
}

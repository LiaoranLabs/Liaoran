export type Tone = "neutral" | "success" | "warning" | "danger";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function shortId(value: unknown): string {
  const raw = text(value);
  if (!raw) return "";
  return raw.length > 12 ? raw.slice(0, 8) : raw;
}

export function panelTone(tone: Tone): string {
  switch (tone) {
    case "success":
      return "border-success-border bg-success-subtle";
    case "warning":
      return "border-warning-border bg-warning-subtle";
    case "danger":
      return "border-danger-border bg-danger-subtle";
    default:
      return "border-tool-border-strong bg-tool-surface-strong";
  }
}


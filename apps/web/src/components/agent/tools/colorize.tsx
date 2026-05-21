// Light theme: doc-style (theme tokens + sparse semantic accents).
// Dark theme: classic phosphor-terminal palette. The dual variants
// are intentional — `text-X-700 dark:text-Y-300` style "same hue,
// different lightness" reads as a desaturated dark theme in light
// mode; rerouting the light side to theme tokens gives the panel a
// distinct light-mode identity.
const ICON_COLORS: Record<string, string> = {
  "○": "text-muted-foreground dark:text-zinc-500",
  "◎": "text-primary dark:text-cyan-400",
  "▶": "text-amber-700 dark:text-yellow-400",
  "✖": "text-destructive dark:text-red-400",
  "✔": "text-emerald-700 dark:text-green-400",
};

export function colorizeLine(line: string): React.ReactNode {
  if (/^[─═]{2,}/.test(line))
    return <span className="font-semibold text-muted-foreground dark:text-purple-400">{line}</span>;
  if (/^#{1,3}\s+/.test(line))
    return <span className="font-semibold text-primary dark:text-cyan-300">{line}</span>;
  if (line.startsWith("✔"))
    return <span className="text-emerald-700 dark:text-green-400">{line}</span>;
  if (line.includes("✖"))
    return <span className="text-destructive dark:text-red-400">{line}</span>;
  if (
    /^(Updated|Created|Assigned|Posted|No matching|No projectId|Task .* not found|Project .* not found|Refusing|Failed)/.test(
      line,
    )
  ) {
    const tone =
      line.startsWith("Refusing") || line.startsWith("Failed")
        ? "text-destructive dark:text-red-300"
        : "text-emerald-700 dark:text-green-300";
    return <span className={tone}>{line}</span>;
  }
  if (/^\s+[○◎▶✖✔]/.test(line)) {
    const m = line.match(/^(\s+)([○◎▶✖✔])\s(.+)$/);
    if (m) return <span><span>{m[1]}</span><span className={ICON_COLORS[m[2]] ?? "text-foreground dark:text-zinc-400"}>{m[2]}</span><span className="text-foreground dark:text-zinc-200"> {m[3]}</span></span>;
  }
  if (
    /^\s*(id|status|assignee|assigned|labels|contexts|priority|energy|due|project|blocker reason|blockedBy|blocks|Boards|Members|Agents):/.test(
      line,
    )
  ) {
    const m = line.match(/^(\s*)([\w ]+):\s*(.*)$/);
    if (m) return <span><span>{m[1]}</span><span className="text-muted-foreground dark:text-zinc-500">{m[2]}:</span><span className="text-foreground dark:text-zinc-400"> {m[3]}</span></span>;
  }
  if (/^\s*-\s+\[/.test(line)) {
    const m = line.match(/^(\s*-\s+\[)([^\]]+)(\]\s+)(.+)$/);
    if (m) return <span><span className="text-muted-foreground dark:text-zinc-500">{m[1]}</span><span className="text-amber-700 dark:text-yellow-300">{m[2]}</span><span className="text-muted-foreground dark:text-zinc-500">{m[3]}</span><span className="text-foreground dark:text-zinc-200">{m[4]}</span></span>;
  }
  if (/^\s*-\s+/.test(line)) {
    const m = line.match(/^(\s*-\s+)(.+)$/);
    if (m) return <span><span className="text-muted-foreground dark:text-zinc-500">{m[1]}</span><span className="text-foreground dark:text-zinc-300">{m[2]}</span></span>;
  }
  if (/^\s+[←→]/.test(line))
    return <span className="text-amber-700 dark:text-orange-400/80">{line}</span>;
  if (/^\s+•/.test(line))
    return <span className="text-foreground dark:text-zinc-400">{line}</span>;
  return <span>{line}</span>;
}

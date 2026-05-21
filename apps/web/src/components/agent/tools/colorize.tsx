const ICON_COLORS: Record<string, string> = {
  "○": "text-tool-muted", "◎": "text-discussion-foreground", "▶": "text-warning-foreground",
  "✖": "text-priority-urgent", "✔": "text-success-foreground",
};

export function colorizeLine(line: string): React.ReactNode {
  if (/^[─═]{2,}/.test(line))
    return <span className="font-semibold text-thinking-foreground">{line}</span>;
  if (/^#{1,3}\s+/.test(line))
    return <span className="font-semibold text-discussion-foreground">{line}</span>;
  if (line.startsWith("✔"))
    return <span className="text-success-foreground">{line}</span>;
  if (line.includes("✖"))
    return <span className="text-priority-urgent">{line}</span>;
  if (
    /^(Updated|Created|Assigned|Posted|No matching|No projectId|Task .* not found|Project .* not found|Refusing|Failed)/.test(
      line,
    )
  ) {
    const tone =
      line.startsWith("Refusing") || line.startsWith("Failed")
        ? "text-danger-foreground"
        : "text-success-foreground";
    return <span className={tone}>{line}</span>;
  }
  if (/^\s+[○◎▶✖✔]/.test(line)) {
    const m = line.match(/^(\s+)([○◎▶✖✔])\s(.+)$/);
    if (m) return <span><span>{m[1]}</span><span className={ICON_COLORS[m[2]] ?? "text-tool-muted"}>{m[2]}</span><span className="text-tool-foreground"> {m[3]}</span></span>;
  }
  if (
    /^\s*(id|status|assignee|assigned|labels|contexts|priority|energy|due|project|blocker reason|blockedBy|blocks|Boards|Members|Agents):/.test(
      line,
    )
  ) {
    const m = line.match(/^(\s*)([\w ]+):\s*(.*)$/);
    if (m) return <span><span>{m[1]}</span><span className="text-tool-muted">{m[2]}:</span><span className="text-tool-muted"> {m[3]}</span></span>;
  }
  if (/^\s*-\s+\[/.test(line)) {
    const m = line.match(/^(\s*-\s+\[)([^\]]+)(\]\s+)(.+)$/);
    if (m) return <span><span className="text-tool-muted">{m[1]}</span><span className="text-warning-foreground">{m[2]}</span><span className="text-tool-muted">{m[3]}</span><span className="text-tool-foreground">{m[4]}</span></span>;
  }
  if (/^\s*-\s+/.test(line)) {
    const m = line.match(/^(\s*-\s+)(.+)$/);
    if (m) return <span><span className="text-tool-muted">{m[1]}</span><span className="text-tool-foreground">{m[2]}</span></span>;
  }
  if (/^\s+[←→]/.test(line))
    return <span className="text-token-project-foreground">{line}</span>;
  if (/^\s+•/.test(line))
    return <span className="text-tool-muted">{line}</span>;
  return <span>{line}</span>;
}

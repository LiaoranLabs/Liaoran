const ICON_COLORS: Record<string, string> = {
  "○": "text-zinc-600 dark:text-zinc-500", "◎": "text-cyan-700 dark:text-cyan-400", "▶": "text-yellow-700 dark:text-yellow-400",
  "✖": "text-red-700 dark:text-red-400", "✔": "text-green-700 dark:text-green-400",
};

export function colorizeLine(line: string): React.ReactNode {
  if (/^[─═]{2,}/.test(line))
    return <span className="font-semibold text-purple-700 dark:text-purple-400">{line}</span>;
  if (/^#{1,3}\s+/.test(line))
    return <span className="font-semibold text-cyan-700 dark:text-cyan-300">{line}</span>;
  if (line.startsWith("✔"))
    return <span className="text-green-700 dark:text-green-400">{line}</span>;
  if (line.includes("✖"))
    return <span className="text-red-700 dark:text-red-400">{line}</span>;
  if (
    /^(Updated|Created|Assigned|Posted|No matching|No projectId|Task .* not found|Project .* not found|Refusing|Failed)/.test(
      line,
    )
  ) {
    const tone =
      line.startsWith("Refusing") || line.startsWith("Failed")
        ? "text-red-700 dark:text-red-300"
        : "text-green-700 dark:text-green-300";
    return <span className={tone}>{line}</span>;
  }
  if (/^\s+[○◎▶✖✔]/.test(line)) {
    const m = line.match(/^(\s+)([○◎▶✖✔])\s(.+)$/);
    if (m) return <span><span>{m[1]}</span><span className={ICON_COLORS[m[2]] ?? "text-zinc-700 dark:text-zinc-400"}>{m[2]}</span><span className="text-zinc-800 dark:text-zinc-200"> {m[3]}</span></span>;
  }
  if (
    /^\s*(id|status|assignee|assigned|labels|contexts|priority|energy|due|project|blocker reason|blockedBy|blocks|Boards|Members|Agents):/.test(
      line,
    )
  ) {
    const m = line.match(/^(\s*)([\w ]+):\s*(.*)$/);
    if (m) return <span><span>{m[1]}</span><span className="text-zinc-600 dark:text-zinc-500">{m[2]}:</span><span className="text-zinc-700 dark:text-zinc-400"> {m[3]}</span></span>;
  }
  if (/^\s*-\s+\[/.test(line)) {
    const m = line.match(/^(\s*-\s+\[)([^\]]+)(\]\s+)(.+)$/);
    if (m) return <span><span className="text-zinc-600 dark:text-zinc-500">{m[1]}</span><span className="text-yellow-700 dark:text-yellow-300">{m[2]}</span><span className="text-zinc-600 dark:text-zinc-500">{m[3]}</span><span className="text-zinc-800 dark:text-zinc-200">{m[4]}</span></span>;
  }
  if (/^\s*-\s+/.test(line)) {
    const m = line.match(/^(\s*-\s+)(.+)$/);
    if (m) return <span><span className="text-zinc-600 dark:text-zinc-500">{m[1]}</span><span className="text-zinc-700 dark:text-zinc-300">{m[2]}</span></span>;
  }
  if (/^\s+[←→]/.test(line))
    return <span className="text-orange-700 dark:text-orange-400/80">{line}</span>;
  if (/^\s+•/.test(line))
    return <span className="text-zinc-700 dark:text-zinc-400">{line}</span>;
  return <span>{line}</span>;
}

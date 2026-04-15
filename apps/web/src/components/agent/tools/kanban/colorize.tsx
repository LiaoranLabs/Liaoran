const ICON_COLORS: Record<string, string> = {
  "○": "text-zinc-500", "◎": "text-cyan-400", "▶": "text-yellow-400",
  "✖": "text-red-400", "✔": "text-green-400",
};

export function colorizeLine(line: string): React.ReactNode {
  if (/^[─═]{2,}/.test(line))
    return <span className="font-semibold text-purple-400">{line}</span>;
  if (line.startsWith("✔"))
    return <span className="text-green-400">{line}</span>;
  if (line.includes("✖"))
    return <span className="text-red-400">{line}</span>;
  if (/^\s+[○◎▶✖✔]/.test(line)) {
    const m = line.match(/^(\s+)([○◎▶✖✔])\s(.+)$/);
    if (m) return <span><span>{m[1]}</span><span className={ICON_COLORS[m[2]] ?? "text-zinc-400"}>{m[2]}</span><span className="text-zinc-200"> {m[3]}</span></span>;
  }
  if (/^\s+(id|status|assignee|assigned|labels|Boards|Members|Agents):/.test(line)) {
    const m = line.match(/^(\s+)([\w]+):\s*(.*)$/);
    if (m) return <span><span>{m[1]}</span><span className="text-zinc-500">{m[2]}:</span><span className="text-zinc-400"> {m[3]}</span></span>;
  }
  if (/^\s+[←→]/.test(line))
    return <span className="text-orange-400/80">{line}</span>;
  if (/^\s+•/.test(line))
    return <span className="text-zinc-400">{line}</span>;
  return <span>{line}</span>;
}

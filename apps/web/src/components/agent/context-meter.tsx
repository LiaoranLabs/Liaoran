import { cn } from "@/lib/utils";

interface ContextMeterProps {
  usedTokens: number;
  maxTokens: number;
  className?: string;
}

export function ContextMeter({ usedTokens, maxTokens, className }: ContextMeterProps) {
  if (maxTokens <= 0 || usedTokens <= 0) return null;

  const percent = Math.min(100, Math.round((usedTokens / maxTokens) * 100));
  const level = percent >= 80 ? "critical" : percent >= 60 ? "warning" : "normal";

  const barColor = {
    normal: "bg-green-500",
    warning: "bg-orange-400",
    critical: "bg-red-500",
  }[level];

  const glowColor = {
    normal: "shadow-[0_0_4px_rgba(76,175,80,0.3)]",
    warning: "shadow-[0_0_4px_rgba(232,168,56,0.4)]",
    critical: "shadow-[0_0_6px_rgba(231,76,60,0.5)]",
  }[level];

  const fmtK = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n));

  return (
    <div className={cn("flex items-center gap-1.5", className)} title={`${fmtK(usedTokens)} / ${fmtK(maxTokens)} tokens (${percent}%)`}>
      <div className={cn("h-2 w-16 rounded-full bg-muted overflow-hidden", glowColor)}>
        <div
          className={cn("h-full rounded-full transition-all duration-500", barColor)}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="text-[10px] text-muted-foreground tabular-nums">
        {fmtK(usedTokens)}
      </span>
    </div>
  );
}

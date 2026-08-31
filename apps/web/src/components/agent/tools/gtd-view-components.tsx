import type { ReactNode } from "react";
import { panelTone, type Tone } from "./gtd-view-model";

export function GtdPanel({
  eyebrow,
  title,
  subtitle,
  tone = "neutral",
  children,
  actions,
}: {
  eyebrow: string;
  title: string;
  subtitle?: ReactNode;
  tone?: Tone;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section
      className={`overflow-hidden rounded-lg border text-xs shadow-sm ${panelTone(tone)}`}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-tool-border-strong px-3 py-2.5 font-sans">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-tool-muted">
            {eyebrow}
          </div>
          <div className="mt-1 truncate text-sm font-semibold text-tool-foreground">
            {title}
          </div>
          {subtitle && (
            <div className="mt-1 text-xs text-tool-muted">{subtitle}</div>
          )}
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {actions}
          </div>
        )}
      </header>
      {children && <div className="px-3 py-3 font-sans">{children}</div>}
    </section>
  );
}

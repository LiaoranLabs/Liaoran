import type { ReactNode } from "react";
import {
  compactMetaValue,
  panelTone,
  shortId,
  statusTone,
  type ChangeRow,
  type MetaItem,
  type ProjectRow,
  type TaskRow,
  type Tone,
} from "./gtd-view-model";

export function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${statusTone(status)}`}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function ShortCode({ value }: { value: string }) {
  return (
    <code className="rounded border border-tool-border-strong bg-tool-surface-strong px-1.5 py-0.5 font-mono text-xs text-tool-foreground">
      {shortId(value) || value}
    </code>
  );
}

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
    <section className={`overflow-hidden rounded-lg border text-xs shadow-sm ${panelTone(tone)}`}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-tool-border-strong px-3 py-2.5 font-sans">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-tool-muted">
            {eyebrow}
          </div>
          <div className="mt-1 truncate text-sm font-semibold text-tool-foreground">
            {title}
          </div>
          {subtitle && <div className="mt-1 text-xs text-tool-muted">{subtitle}</div>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div>}
      </header>
      {children && <div className="px-3 py-3 font-sans">{children}</div>}
    </section>
  );
}

export interface CommentEntry {
  author: string;
  time: string;
  text: string;
}

export function TaskRows({ rows }: { rows: TaskRow[] }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-md border border-tool-border bg-tool-surface-muted px-3 py-4 text-center text-sm text-tool-muted">
        No tasks to show.
      </div>
    );
  }

  return (
    <div className="divide-y divide-tool-border overflow-hidden rounded-md border border-tool-border bg-tool-surface-muted">
      {rows.map((row) => (
        <article key={row.id} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start">
          <div className="shrink-0">
            <StatusBadge status={row.status} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="break-words text-sm font-medium leading-5 text-tool-foreground">
              {row.title}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-tool-muted">
              <ShortCode value={row.id} />
              {row.meta.map((item) => (
                <span key={`${row.id}-${item.key}-${item.value}`} className="rounded-full border border-tool-border-strong bg-tool-chip px-2 py-0.5">
                  {item.label}: {compactMetaValue(item)}
                </span>
              ))}
            </div>
            {row.note && (
              <div className="mt-2 rounded-md border border-warning-border bg-warning-subtle px-2 py-1.5 text-xs leading-5 text-warning-foreground">
                {row.note}
              </div>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

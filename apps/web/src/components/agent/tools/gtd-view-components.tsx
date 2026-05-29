import type { ReactNode } from "react";
import {
  compactMetaValue,
  panelTone,
  parseComments,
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

export function MetaGrid({ items }: { items: MetaItem[] }) {
  const visible = items.filter((item) => item.value !== "" && item.value !== "null");
  if (visible.length === 0) return null;

  return (
    <dl className="grid gap-2 sm:grid-cols-2">
      {visible.map((item) => (
        <div key={`${item.key}-${item.value}`} className="rounded-md border border-tool-border-strong bg-tool-surface px-2.5 py-2">
          <dt className="text-xs font-medium uppercase tracking-wide text-tool-muted">
            {item.label}
          </dt>
          <dd className="mt-0.5 break-words text-xs text-tool-foreground">
            {compactMetaValue(item)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function BodySection({ title, lines }: { title: string; lines: string[] }) {
  const body = lines.join("\n").trim();
  if (!body) return null;
  return (
    <section className="space-y-1.5">
      <h4 className="text-xs font-semibold uppercase tracking-widest text-tool-muted">
        {title}
      </h4>
      <div className="whitespace-pre-wrap rounded-md border border-tool-border bg-tool-surface px-3 py-2 text-sm leading-6 text-tool-foreground">
        {body}
      </div>
    </section>
  );
}

export function ChangeRows({ rows }: { rows: ChangeRow[] }) {
  if (rows.length === 0) {
    return <p className="text-sm text-tool-muted">No fields changed.</p>;
  }

  return (
    <div className="space-y-2">
      {rows.map((row) => (
        <div
          key={`${row.label}-${row.before ?? ""}-${row.after ?? ""}`}
          className="rounded-md border border-tool-border bg-tool-surface px-3 py-2"
        >
          <div className="text-xs font-semibold uppercase tracking-wide text-tool-muted">
            {row.label}
          </div>
          {row.before !== undefined ? (
            <div className="mt-1 grid gap-1 text-xs leading-5 sm:grid-cols-[1fr_auto_1fr] sm:items-start">
              <span className="whitespace-pre-wrap break-words text-tool-muted">
                {row.before}
              </span>
              <span className="hidden text-tool-muted sm:inline">→</span>
              <span className="whitespace-pre-wrap break-words font-medium text-tool-foreground">
                {row.after}
              </span>
            </div>
          ) : (
            <div className="mt-1 whitespace-pre-wrap break-words text-xs font-medium leading-5 text-tool-foreground">
              {row.after}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function Comments({ lines }: { lines: string[] }) {
  const comments = parseComments(lines);
  if (comments.length === 0) return <BodySection title="Comments" lines={lines} />;

  return (
    <section className="space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-widest text-tool-muted">
        Comments
      </h4>
      <div className="divide-y divide-tool-border rounded-md border border-tool-border bg-tool-surface-muted">
        {comments.map((comment, index) => (
          <article key={`${comment.time}-${comment.author}-${index}`} className="px-3 py-2">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xs font-semibold text-tool-foreground">
                {comment.author}
              </span>
              <time className="text-xs text-tool-muted">{comment.time}</time>
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-tool-foreground">
              {comment.text}
            </p>
          </article>
        ))}
      </div>
    </section>
  );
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

export function ProjectRows({ rows }: { rows: ProjectRow[] }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-md border border-tool-border bg-tool-surface-muted px-3 py-4 text-center text-sm text-tool-muted">
        No projects to show.
      </div>
    );
  }

  return (
    <div className="divide-y divide-tool-border overflow-hidden rounded-md border border-tool-border bg-tool-surface-muted">
      {rows.map((row) => (
        <article key={row.id} className="px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 truncate text-sm font-medium text-tool-foreground">
              {row.name}
            </div>
            {row.archived && <StatusBadge status="archived" />}
            <ShortCode value={row.id} />
          </div>
          {row.dir && (
            <div className="mt-1.5 break-all font-mono text-xs leading-5 text-tool-muted">
              {row.dir}
            </div>
          )}
          {row.description && (
            <p className="mt-1.5 text-xs leading-5 text-tool-muted">
              {row.description}
            </p>
          )}
        </article>
      ))}
    </div>
  );
}

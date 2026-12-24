import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ChevronRight, ExternalLink, FileText } from "lucide-react";
import {
  TOOL_PREVIEW_ITEMS,
  TOOL_PREVIEW_LINES,
  toolDiff,
  toolTextPreview,
} from "@liaoran/shared/agent/tool-content";
import type {
  ToolDetail,
  ToolTarget,
} from "@liaoran/shared/agent/tool-display";
import {
  browserOutputText,
  type BrowserDetail,
} from "@liaoran/shared/agent/browser-display";
import type { TranslationKey } from "@liaoran/shared/locales";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";
import { renderGtdToolResult } from "./gtd";

export function ToolLink({
  target,
  children,
  className = "",
}: {
  target: ToolTarget;
  children: ReactNode;
  className?: string;
}) {
  if (target.kind === "task")
    return (
      <button
        type="button"
        className={className}
        onClick={() => useUiStore.getState().openTaskDetail(target.value)}
      >
        {children}
      </button>
    );
  if (target.kind === "file")
    return (
      <Link
        to={`/workspace?path=${encodeURIComponent(target.value)}`}
        className={className}
      >
        {children}
      </Link>
    );
  return (
    <a
      href={target.value}
      target="_blank"
      rel="noreferrer noopener"
      className={className}
    >
      {children}
    </a>
  );
}

function More({
  more,
  limit,
  onChange,
  step = TOOL_PREVIEW_LINES,
}: {
  more: boolean;
  limit: number;
  onChange: (limit: number) => void;
  step?: number;
}) {
  const { t } = useI18n();
  if (!more && limit <= step) return null;
  return (
    <div className="flex gap-3 border-t border-border/60 px-3 py-2 text-xs">
      {more && (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground"
          onClick={() => onChange(limit + step)}
        >
          {t("terminal.tool.showMore")}
        </button>
      )}
      {limit > step && (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground"
          onClick={() => onChange(step)}
        >
          {t("terminal.tool.showLess")}
        </button>
      )}
    </div>
  );
}

export function ToolText({
  text,
  code = false,
  plain = false,
  label,
  danger = false,
}: {
  text: string;
  code?: boolean;
  plain?: boolean;
  label?: TranslationKey;
  danger?: boolean;
}) {
  const { t } = useI18n();
  const step = plain ? 5 : TOOL_PREVIEW_LINES;
  const [limit, setLimit] = useState(step);
  const preview = useMemo(
    () => toolTextPreview(text, limit, plain ? 64 : 400),
    [text, limit, plain],
  );
  const color = danger ? "text-danger-foreground" : "text-foreground";
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-muted/20">
      {label && (
        <div className="border-b border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground">
          {t(label)}
        </div>
      )}
      {code ? (
        <pre
          className={`overflow-x-auto whitespace-pre p-3 font-mono text-xs leading-5 ${color}`}
        >
          {preview.text || t("terminal.tool.noOutput")}
        </pre>
      ) : (
        <div className={`p-3 ${color}`}>
          {!plain && looksLikeMarkdown(preview.text) ? (
            <MarkdownViewer content={preview.text} compact />
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-6">
              {preview.text || t("terminal.tool.noOutput")}
            </p>
          )}
        </div>
      )}
      <More
        more={preview.hasMore}
        limit={limit}
        onChange={setLimit}
        step={step}
      />
    </div>
  );
}

function FileDetail({
  detail,
}: {
  detail: Extract<ToolDetail, { kind: "file" }>;
}) {
  const { t } = useI18n();
  const [limit, setLimit] = useState(TOOL_PREVIEW_LINES);
  const preview = useMemo(
    () => toolTextPreview(detail.content ?? "", limit),
    [detail.content, limit],
  );
  const lines = preview.text ? preview.text.split("\n") : [];
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-muted/20">
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2 text-xs">
        <FileText className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-mono">{detail.path}</span>
        {detail.totalLines !== undefined && (
          <span className="shrink-0 text-muted-foreground">
            {t("terminal.tool.lines").replace(
              "{count}",
              String(detail.totalLines),
            )}
          </span>
        )}
        {detail.path.startsWith("/") && (
          <ToolLink
            target={{ kind: "file", value: detail.path }}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <ExternalLink className="size-3.5" />
            <span className="sr-only">{t("terminal.tool.openFile")}</span>
          </ToolLink>
        )}
      </div>
      {detail.info && (
        <p className="px-3 py-2 text-xs text-muted-foreground">{detail.info}</p>
      )}
      {detail.content !== undefined && (
        <div className="overflow-x-auto py-2 font-mono text-xs leading-5">
          {lines.map((line, index) => {
            const numbered = /^(\d+)\t(.*)$/.exec(line);
            const lineNumber = numbered?.[1] ?? (detail.fromLine ?? 1) + index;
            return (
              <div key={lineNumber} className="flex min-w-fit">
                <span className="w-10 shrink-0 select-none pr-3 text-right tabular-nums text-muted-foreground">
                  {lineNumber}
                </span>
                <pre className="pr-3 text-foreground">
                  {(numbered?.[2] ?? line) || " "}
                </pre>
              </div>
            );
          })}
          {lines.length === 0 && (
            <p className="px-3 text-muted-foreground">
              {t("terminal.tool.noOutput")}
            </p>
          )}
        </div>
      )}
      <More more={preview.hasMore} limit={limit} onChange={setLimit} />
    </div>
  );
}

function DiffDetail({
  detail,
}: {
  detail: Extract<ToolDetail, { kind: "diff" }>;
}) {
  const { t } = useI18n();
  const [limit, setLimit] = useState(TOOL_PREVIEW_LINES);
  const diff = useMemo(
    () => toolDiff(detail.oldText, detail.newText),
    [detail.oldText, detail.newText],
  );
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-muted/20">
      <div className="flex gap-3 border-b border-border/60 px-3 py-2 font-mono text-xs">
        <span className="min-w-0 flex-1 truncate">{detail.path}</span>
        <span className="text-danger-foreground">
          {diff.approximate ? "≈" : ""}−{diff.removed}
        </span>
        <span className="text-success-foreground">+{diff.added}</span>
      </div>
      <div className="overflow-x-auto py-2 font-mono text-xs leading-5">
        {diff.lines.slice(0, limit).map((line, index) => (
          <div
            key={`${line.type}:${line.oldNum}:${line.newNum}:${line.text === "…" ? diff.lines[index + 1]?.oldNum : ""}`}
            className={`flex min-w-fit ${line.type === "added" ? "bg-diff-added text-success-foreground" : line.type === "removed" ? "bg-diff-removed text-danger-foreground" : "text-muted-foreground"}`}
          >
            <span className="w-10 shrink-0 select-none pr-2 text-right tabular-nums">
              {line.oldNum ?? ""}
            </span>
            <span className="w-10 shrink-0 select-none pr-2 text-right tabular-nums">
              {line.newNum ?? ""}
            </span>
            <pre className="pr-3">
              {line.type === "added"
                ? "+"
                : line.type === "removed"
                  ? "−"
                  : " "}{" "}
              {line.text || " "}
            </pre>
          </div>
        ))}
      </div>
      <More
        more={diff.lines.length > limit}
        limit={limit}
        onChange={setLimit}
      />
      {diff.lines.length === 0 && (
        <p className="p-3 text-xs text-muted-foreground">
          {t("terminal.tool.noOutput")}
        </p>
      )}
    </div>
  );
}

function ItemDetail({
  detail,
}: {
  detail: Extract<ToolDetail, { kind: "items" }>;
}) {
  const { t } = useI18n();
  const [limit, setLimit] = useState(TOOL_PREVIEW_ITEMS);
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-muted/20">
      <div className="divide-y divide-border/60">
        {detail.items.slice(0, limit).map((item) => (
          <div
            key={`${item.target?.value ?? item.label}:${item.detail ?? ""}`}
            className="min-w-0 px-3 py-2.5"
          >
            {item.target ? (
              <ToolLink
                target={item.target}
                className="inline-flex max-w-full items-center gap-1.5 break-all text-sm font-medium text-primary hover:underline"
              >
                <span>{item.label}</span>
                <ExternalLink className="size-3 shrink-0" />
              </ToolLink>
            ) : (
              <p className="break-words text-sm font-medium">{item.label}</p>
            )}
            {item.target?.kind === "url" && (
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {new URL(item.target.value).hostname}
              </p>
            )}
            {item.detail && (
              <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">
                {item.detail}
              </p>
            )}
          </div>
        ))}
      </div>
      {detail.items.length === 0 && (
        <p className="p-3 text-xs text-muted-foreground">
          {t("terminal.tool.noMatches")}
        </p>
      )}
      {detail.truncated && (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {t("terminal.tool.truncated")}
        </p>
      )}
      <More
        more={detail.items.length > limit}
        limit={limit}
        onChange={setLimit}
        step={TOOL_PREVIEW_ITEMS}
      />
    </div>
  );
}

function CommandDetail({
  detail,
}: {
  detail: Extract<ToolDetail, { kind: "command" }>;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <div className="rounded-lg border border-border bg-muted/20 px-3 py-2">
        <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5">
          $ {detail.command}
        </pre>
        {detail.cwd && (
          <p className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
            {detail.cwd}
          </p>
        )}
        <div className="mt-1 flex gap-3 text-[11px] text-muted-foreground">
          {detail.exitCode !== null && (
            <span
              className={detail.exitCode === 0 ? "" : "text-danger-foreground"}
            >
              {t("terminal.tool.exit").replace(
                "{count}",
                String(detail.exitCode),
              )}
            </span>
          )}
          {detail.durationMs !== undefined && (
            <span>{Math.round(detail.durationMs / 100) / 10}s</span>
          )}
        </div>
      </div>
      {detail.stdout && (
        <ToolText text={detail.stdout} code label="terminal.tool.output" />
      )}
      {detail.stderr && <ToolText text={detail.stderr} code danger />}
      {!detail.stdout && !detail.stderr && (
        <p className="text-xs text-muted-foreground">
          {t("terminal.tool.noOutput")}
        </p>
      )}
      {detail.truncated && (
        <p className="text-xs text-muted-foreground">
          {t("terminal.tool.truncated")}
        </p>
      )}
    </div>
  );
}

export function TechnicalDetails({ children }: { children: () => ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1 py-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={`size-3.5 ${open ? "rotate-90" : ""}`} />
        {t("terminal.tool.technical")}
      </button>
      {open && children()}
    </div>
  );
}

function BrowserTechnical({ code, result }: BrowserDetail["technical"]) {
  if (!code && !result) return null;
  return (
    <TechnicalDetails>
      {() => (
        <>
          {code && (
            <ToolText code label="terminal.tool.browserScript" text={code} />
          )}
          {result && (
            <ToolText
              code
              label="terminal.tool.browserResponse"
              text={browserOutputText(result)}
            />
          )}
        </>
      )}
    </TechnicalDetails>
  );
}

function BrowserResult({ detail }: { detail: BrowserDetail }) {
  const { t } = useI18n();
  const { page, text, items, screenshot, technical } = detail;
  return (
    <div className="min-w-0 space-y-2">
      {page && (
        <div className="min-w-0 text-sm">
          {page.target ? (
            <ToolLink
              target={page.target}
              className="inline-flex max-w-full items-center gap-1.5 text-primary hover:underline"
            >
              <span className="min-w-0 wrap-anywhere font-medium">
                {page.label}
              </span>
              <ExternalLink className="size-3 shrink-0" />
            </ToolLink>
          ) : (
            <p className="wrap-anywhere font-medium">{page.label}</p>
          )}
          {page.detail && (
            <p className="mt-0.5 wrap-anywhere text-xs text-muted-foreground">
              {page.detail}
            </p>
          )}
        </div>
      )}
      {screenshot && (
        <img
          src={screenshot}
          alt={t("terminal.tool.screenshot")}
          className="max-h-96 max-w-full rounded-md border border-border object-contain"
        />
      )}
      {detail.note && (
        <p className="text-xs text-muted-foreground">{detail.note}</p>
      )}
      {text && <ToolText plain text={text} label="terminal.tool.pageText" />}
      {items.length > 0 && <ItemDetail detail={{ kind: "items", items }} />}
      <BrowserTechnical {...technical} />
    </div>
  );
}

export function ToolDetails({ details }: { details: ToolDetail[] }) {
  return (
    <div className="space-y-2">
      {details.map((detail) => {
        const key = `${detail.kind}:${"label" in detail ? detail.label : ""}`;
        switch (detail.kind) {
          case "browser":
            return <BrowserResult key={key} detail={detail} />;
          case "gtd":
            return <div key={key}>{renderGtdToolResult(detail.result)}</div>;
          case "file":
            return <FileDetail key={key} detail={detail} />;
          case "diff":
            return <DiffDetail key={key} detail={detail} />;
          case "items":
            return <ItemDetail key={key} detail={detail} />;
          case "command":
            return <CommandDetail key={key} detail={detail} />;
          case "text":
            return <ToolText key={key} {...detail} />;
        }
      })}
    </div>
  );
}

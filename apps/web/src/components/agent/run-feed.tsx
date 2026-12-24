import { LiaoranIcon } from "@/components/logo-mark";
import { memo, useState, type ReactNode } from "react";
import { isAiCreditBlockedRun } from "@liaoran/shared/agent/billing-block";
import { AiCreditBlock } from "../billing/ai-credit-block";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Loader2,
  Repeat2,
  Terminal,
} from "lucide-react";
import {
  groupCodeSteps,
  runHeaderSegments,
  type PlanItem,
  type RunCodeGroup,
  type RunHeaderInput,
  type RunPart,
  type RunTurn,
} from "@liaoran/shared/agent/run-view";
import { codeGroupDisplay } from "@liaoran/shared/agent/tool-display";
import {
  formatStepRange,
  formatStepTimestamp,
} from "@liaoran/shared/agent/timeline";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { formatLocalDateTime } from "@liaoran/shared/util/date";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import { useI18n } from "@/lib/i18n";
import { AgentToolRow } from "./tool-row";
import { TechnicalDetails } from "./tools/tool-details";

function Ts({ ts }: { ts: string }) {
  const label = formatStepTimestamp(ts);
  if (!label) return null;
  return (
    <time
      dateTime={ts}
      className="shrink-0 select-none whitespace-nowrap font-mono text-[10px] tabular-nums text-tool-muted"
    >
      {label}
    </time>
  );
}

const ReasoningRow = memo(function ReasoningRow({
  text,
  ts,
}: {
  text: string;
  ts: string;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="mt-1.5">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-tool-muted hover:bg-tool-surface-muted"
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className="shrink-0 text-xs">{t("terminal.thinking")}</span>
        {!expanded && (
          <span className="min-w-0 flex-1 truncate text-xs">
            {text.split("\n", 1)[0].replaceAll("**", "")}
          </span>
        )}
        <span className="ml-auto shrink-0">
          <Ts ts={ts} />
        </span>
      </button>
      {expanded && (
        <div className="mt-1 pl-[22px]">
          <MarkdownViewer
            content={text}
            compact
            className="rounded-md border border-tool-border bg-tool-surface-muted px-3 py-2 text-tool-muted [&_p]:text-xs"
          />
        </div>
      )}
    </div>
  );
});

const MessageBubble = memo(function MessageBubble({
  role,
  text,
  author,
  timestamp,
}: Omit<Extract<RunPart, { kind: "message" }>, "kind" | "key">) {
  const isUser = role === "user";
  return (
    <div
      className={`mt-4 flex ${isUser ? "justify-end" : "items-start gap-2.5"}`}
    >
      {!isUser && (
        <LiaoranIcon className="mt-1 size-4 shrink-0 text-tool-muted" />
      )}
      <div
        className={`min-w-0 ${isUser ? "flex max-w-[85%] flex-col items-end" : "flex-1"}`}
      >
        <div
          className={`mb-1 flex items-center gap-2 ${isUser ? "justify-end" : ""}`}
        >
          {!isUser && author && (
            <span className="min-w-0 truncate text-xs font-medium text-tool-muted">
              {author}
            </span>
          )}
          <span className={isUser ? "" : "ml-auto shrink-0"}>
            <Ts ts={timestamp} />
          </span>
        </div>
        <div
          className={`min-w-0 break-words text-sm leading-relaxed ${
            isUser
              ? "max-w-full rounded-2xl bg-muted px-4 py-2.5 text-foreground"
              : "text-foreground"
          }`}
        >
          {!isUser && looksLikeMarkdown(text) ? (
            <MarkdownViewer content={text} />
          ) : (
            <p className="whitespace-pre-wrap">{text}</p>
          )}
        </div>
      </div>
    </div>
  );
});

const RecurringTriggerRow = memo(function RecurringTriggerRow({
  scheduledAt,
  text,
}: Pick<
  Extract<RunPart, { kind: "recurring-trigger" }>,
  "scheduledAt" | "text"
>) {
  const { t } = useI18n();
  return (
    <div className="mt-4 overflow-hidden rounded-lg border border-tool-border bg-tool-surface-muted">
      <div className="flex items-center gap-2 px-3 pt-3 text-xs font-medium text-foreground">
        <Repeat2 className="size-3.5 shrink-0 text-tool-muted" />
        {t("terminal.recurringRun")}
      </div>
      <dl className="flex flex-wrap gap-x-3 gap-y-1 px-3 pt-2 text-xs">
        <dt className="text-tool-muted">{t("terminal.scheduledFor")}</dt>
        <dd className="font-mono text-foreground">
          <time dateTime={scheduledAt} title={scheduledAt}>
            {formatLocalDateTime(new Date(scheduledAt))}
          </time>
        </dd>
      </dl>
      <details className="group/prompt">
        <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 text-xs text-tool-muted hover:bg-muted [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-3.5 shrink-0 group-open/prompt:rotate-90" />
          {t("terminal.triggerPrompt")}
        </summary>
        <p className="whitespace-pre-wrap break-words border-t border-tool-border px-3 py-3 text-xs leading-relaxed text-tool-muted">
          {text}
        </p>
      </details>
    </div>
  );
});

function CodeGroupRow({ group }: { group: RunCodeGroup }) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const { title, stages } = codeGroupDisplay(group, locale);
  const time = formatStepRange(group.parts);
  return (
    <div className="mt-1.5 min-w-0">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        title={[title, time].filter(Boolean).join(" · ")}
        className="flex min-h-9 w-full items-center gap-2 rounded-md px-1 text-left text-[13px] hover:bg-muted/40"
      >
        <Code2 className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-balance wrap-anywhere font-medium">
          {title}
        </span>
        <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
          {t("terminal.tool.codeSteps").replace(
            "{count}",
            String(group.parts.length),
          )}
        </span>
        <ChevronRight
          className={`size-3.5 shrink-0 text-muted-foreground ${expanded ? "rotate-90" : ""}`}
        />
      </button>
      {expanded && (
        <div className="ml-3 border-l border-border pl-3">
          {time && (
            <div className="text-balance font-mono text-[11px] tabular-nums text-tool-muted">
              {time}
            </div>
          )}
          <ol className="space-y-1.5 py-1">
            {stages.map((stage) => (
              <li
                key={stage.range}
                className="flex items-baseline gap-2 text-[13px]"
              >
                <span className="min-w-7 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {stage.range}
                </span>
                <span className="min-w-0 wrap-anywhere">
                  {stage.title}
                  {stage.subject && (
                    <span className="ml-1.5 text-xs text-muted-foreground">
                      {stage.subject}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ol>
          <TechnicalDetails>
            {() =>
              group.parts.map(({ key, ...part }, index) => (
                <AgentToolRow key={key} {...part} stepNumber={index + 1} />
              ))
            }
          </TechnicalDetails>
        </div>
      )}
    </div>
  );
}

function renderPart(part: RunPart | RunCodeGroup): ReactNode {
  switch (part.kind) {
    case "code-group":
      return <CodeGroupRow key={part.key} group={part} />;
    case "recurring-trigger":
      return (
        <RecurringTriggerRow
          key={part.key}
          scheduledAt={part.scheduledAt}
          text={part.text}
        />
      );
    case "message":
      return (
        <MessageBubble
          key={part.key}
          role={part.role}
          author={part.author}
          text={part.text}
          timestamp={part.timestamp}
        />
      );
    case "reasoning":
      return (
        <ReasoningRow key={part.key} text={part.text} ts={part.timestamp} />
      );
    case "tool":
      return (
        <AgentToolRow
          key={part.key}
          toolName={part.toolName}
          status={part.status}
          args={part.args}
          result={part.result}
          timestamp={part.timestamp}
        />
      );
  }
}

function PlanGlyph({ status }: { status: PlanItem["status"] }) {
  if (status === "done")
    return <Check className="h-3.5 w-3.5 shrink-0 text-success-foreground" />;
  if (status === "in_progress")
    return (
      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-priority-high" />
    );
  return (
    <span className="h-2 w-2 shrink-0 rounded-full border border-tool-muted" />
  );
}

export function LivePlan({ items }: { items: PlanItem[] }) {
  if (items.length === 0) return null;
  const done = items.filter((i) => i.status === "done").length;
  return (
    <div className="mb-3 overflow-hidden rounded-md border border-tool-border bg-tool-surface-muted">
      <div className="flex items-center justify-between border-b border-tool-border px-3 py-1.5 font-mono text-[11px] text-tool-muted">
        <span>Plan</span>
        <span className="tabular-nums">
          {done}/{items.length}
        </span>
      </div>
      {items.map((item, i) => (
        <div
          key={`${i}-${item.label}`}
          className={`flex items-center gap-2 px-3 py-1.5 text-[13px] ${
            i > 0 ? "border-t border-tool-border" : ""
          }`}
        >
          <span className="flex h-5 w-3.5 shrink-0 items-center justify-center">
            <PlanGlyph status={item.status} />
          </span>
          <span
            className={`min-w-0 flex-1 break-words ${
              item.status === "done"
                ? "text-tool-muted line-through"
                : item.status === "pending"
                  ? "text-tool-muted"
                  : "font-medium text-foreground"
            }`}
          >
            {item.label}
          </span>
        </div>
      ))}
    </div>
  );
}

export function RunHeader(input: RunHeaderInput) {
  const segments = runHeaderSegments(input);
  if (segments.length === 0) return null;
  return (
    <div className="mb-3 border-b border-tool-border pb-2 font-mono text-[11px] text-tool-muted">
      {segments.join("  ·  ")}
    </div>
  );
}

export function RunFeed({
  turns,
  status,
  isStreaming = false,
  errorText,
}: {
  turns: RunTurn[];
  status: string | undefined;
  isStreaming?: boolean;
  errorText?: string | null;
}) {
  const { t } = useI18n();

  const creditBlocked = isAiCreditBlockedRun({
    error: errorText,
    status,
    isStreaming,
  });

  if (!turns.some((turn) => turn.parts.length > 0)) {
    if (creditBlocked) return <AiCreditBlock />;
    return (
      <div className="flex h-full min-h-28 items-center justify-center">
        <div className="text-center">
          <Terminal className="mx-auto mb-3 h-10 w-10 text-tool-muted" />
          <p className="font-mono text-sm text-tool-muted">
            {t("terminal.waiting")}
          </p>
          {status === "pending" && (
            <p className="mt-2 font-mono text-xs text-tool-muted">
              {t("terminal.queued")}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div>
      {turns.map((turn) =>
        turn.parts.length > 0 ? (
          <div key={turn.key} className="mt-6 first:mt-0">
            {groupCodeSteps(turn.parts).map(renderPart)}
          </div>
        ) : null,
      )}
      {(status === "running" || isStreaming) && (
        <div
          role="status"
          className="mt-4 flex items-center gap-2 pl-1 text-xs text-tool-muted"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>{t("terminal.working")}</span>
        </div>
      )}
      {status === "completed" && !isStreaming && (
        <div className="mt-4 border-t border-tool-border-strong pt-3 text-xs text-tool-muted">
          {t("terminal.completed")}
        </div>
      )}
      {creditBlocked && (
        <div className="mt-4">
          <AiCreditBlock />
        </div>
      )}
      {status === "failed" && !creditBlocked && (
        <div className="mt-4 border-t border-danger-border pt-3 text-xs text-priority-urgent">
          <p className="font-semibold">{t("terminal.failed")}</p>
          {errorText && (
            <pre className="mt-1 whitespace-pre-wrap break-all text-priority-urgent/90">
              {errorText}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

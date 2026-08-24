/**
 * The redesigned terminal feed — renders the shared RunView (typed
 * parts) with the new grammar: reasoning ≠ tool ≠ message, a per-tool
 * status state-machine (spinner / check / ✗), a human one-liner that's
 * present-tense while running, and depth one click away (reusing the
 * per-tool cards in ./tools — the same ones that show the outcome note
 * and "what the agent read").
 *
 * Replaces the old activityEntries rendering in agent-task-log-feed.tsx.
 * The composer / scroll / message-source shell stays there; this owns
 * only the feed body.
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Terminal,
  User,
  X,
} from "lucide-react";
import { Link } from "react-router";
import {
  formatRunTimestamp,
  runHeaderSegments,
  type PlanItem,
  type RunHeaderInput,
  type RunPart,
  type ToolStatus,
} from "@liaoran/shared/agent/run-view";
import type { AgentStepLog } from "@liaoran/shared/agent/timeline";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales";
import { renderCustomResult } from "./tools";

/** Plan-gated tools return `[plan-upgrade-required] feature=…` as their
 * result (see the cloud's plan-gated-tools.ts). Render a readable card
 * instead of the raw directive text. */
const PLAN_GATE_BLOCK_MARKER = "[plan-upgrade-required]";
const PLAN_GATE_MESSAGE_KEYS: Record<string, TranslationKey> = {
  webAccess: "agent.featureBlocked.message.webAccess",
  codeExecution: "agent.featureBlocked.message.codeExecution",
  skills: "agent.featureBlocked.message.skills",
};

function parsePlanGateFeature(result: string): string | null {
  if (!result.startsWith(PLAN_GATE_BLOCK_MARKER)) return null;
  const firstLine = result.split("\n", 1)[0] ?? "";
  return /feature=([\w-]+)/.exec(firstLine)?.[1] ?? "generic";
}

function PlanGateBlock({ feature }: { feature: string }) {
  const { t } = useI18n();
  const messageKey =
    PLAN_GATE_MESSAGE_KEYS[feature] ?? "agent.featureBlocked.message.generic";
  return (
    <div className="mt-1 flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted/40 px-3 py-2">
      <span className="min-w-0 flex-1 text-sm leading-6 text-foreground">
        {t(messageKey)}
      </span>
      {feature !== "webAccess" ? (
        <Link
          to="/settings/billing"
          onClick={(e) => e.stopPropagation()}
          className="inline-flex h-8 shrink-0 items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {t("agent.featureBlocked.action")}
        </Link>
      ) : null}
    </div>
  );
}

function StatusGlyph({ status }: { status: ToolStatus }) {
  switch (status) {
    case "running":
      return (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-priority-high" />
      );
    case "done":
      // Success is the norm — a subtle neutral dot, not a green check on
      // every row. Colour/icons are reserved for running and error.
      return <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-tool-muted" />;
    case "error":
      return <X className="h-3.5 w-3.5 shrink-0 text-priority-urgent" />;
    default:
      return (
        <span className="h-2 w-2 shrink-0 rounded-full border border-tool-muted" />
      );
  }
}

function Ts({ ts }: { ts: string }) {
  return (
    <span className="shrink-0 select-none font-mono text-[10px] tabular-nums text-tool-muted">
      {formatRunTimestamp(ts)}
    </span>
  );
}

/** Reconstruct the AgentStepLog pair the per-tool card renderers expect
 * from a RunView tool part. */
function toStepLogs(part: Extract<RunPart, { kind: "tool" }>): {
  call: AgentStepLog;
  result?: AgentStepLog;
} {
  const call: AgentStepLog = {
    step: 0,
    type: "tool_call",
    toolName: part.toolName,
    args: part.args,
    timestamp: part.timestamp,
  };
  const result: AgentStepLog | undefined =
    part.result != null
      ? {
          step: 0,
          type: "tool_result",
          toolName: part.toolName,
          result: part.result,
          timestamp: part.timestamp,
        }
      : undefined;
  return { call, result };
}

function ToolRow({ part }: { part: Extract<RunPart, { kind: "tool" }> }) {
  const planGate =
    typeof part.result === "string" ? parsePlanGateFeature(part.result) : null;
  // Building the card tree (parse + render) is skipped while collapsed
  // wouldn't help — the feed re-runs on every stream tick, so memoise it
  // to the fields it actually depends on.
  const custom = useMemo(() => {
    if (planGate) return null;
    const { call, result } = toStepLogs(part);
    return renderCustomResult(call, result);
  }, [planGate, part.toolName, part.args, part.result, part.status]);
  const hasRawOutput =
    !custom &&
    !planGate &&
    typeof part.result === "string" &&
    part.result.trim().length > 0;
  const hasDetail = Boolean(custom) || hasRawOutput;
  const isError = part.status === "error";
  const [expanded, setExpanded] = useState(isError);

  const line = part.status === "running" ? part.activeForm : part.label;

  return (
    <div className="mt-1.5">
      <button
        type="button"
        disabled={!hasDetail}
        onClick={() => hasDetail && setExpanded((v) => !v)}
        className={`flex w-full items-start gap-2 rounded px-1 py-0.5 text-left ${
          hasDetail ? "cursor-pointer hover:bg-tool-surface-muted" : "cursor-default"
        }`}
      >
        <span className="flex h-5 shrink-0 items-center">
          <StatusGlyph status={part.status} />
        </span>
        <span
          className={`min-w-0 flex-1 break-words text-[13px] leading-5 ${
            isError ? "text-priority-urgent" : "text-foreground"
          }`}
        >
          {line}
        </span>
        {hasDetail && (
          <span className="flex h-5 shrink-0 items-center">
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5 text-tool-muted" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-tool-muted" />
            )}
          </span>
        )}
        <span className="flex h-5 shrink-0 items-center">
          <Ts ts={part.timestamp} />
        </span>
      </button>
      {planGate && (
        <div className="pl-[22px]">
          <PlanGateBlock feature={planGate} />
        </div>
      )}
      {expanded && hasDetail && (
        <div className="mt-1 pl-[22px]">
          {custom ?? (
            <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-tool-border bg-tool-surface-muted px-3 py-2 text-xs leading-5 text-tool-foreground">
              {part.result}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function ReasoningRow({ text, ts }: { text: string; ts: string }) {
  const [expanded, setExpanded] = useState(false);
  const words = useMemo(() => text.trim().split(/\s+/).length, [text]);
  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-tool-muted hover:bg-tool-surface-muted"
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className="text-xs italic">Thought · {words} words</span>
        <span className="ml-auto">
          <Ts ts={ts} />
        </span>
      </button>
      {expanded && (
        <div className="mt-1 pl-[22px]">
          <div className="whitespace-pre-wrap break-words rounded-md border border-tool-border bg-tool-surface-muted px-3 py-2 text-xs leading-5 text-tool-muted">
            {text}
          </div>
        </div>
      )}
    </div>
  );
}

function MessageBubble({
  part,
}: {
  part: Extract<RunPart, { kind: "message" }>;
}) {
  const isUser = part.role === "user";
  return (
    <div className="mt-2.5 flex items-start gap-2 px-1">
      <span
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
          isUser
            ? "bg-tool-surface-muted text-tool-muted"
            : "bg-success/15 text-success-foreground"
        }`}
      >
        {isUser ? <User className="h-3 w-3" /> : <Bot className="h-3 w-3" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex items-center gap-2">
          {!isUser && part.author && (
            <span className="font-mono text-[10px] uppercase tracking-wider text-tool-muted">
              {part.author}
            </span>
          )}
          <span className="ml-auto">
            <Ts ts={part.timestamp} />
          </span>
        </div>
        <div
          className={`whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm leading-relaxed ${
            isUser
              ? "bg-tool-surface-muted text-foreground"
              : "border border-tool-border bg-card text-foreground"
          }`}
        >
          {part.text}
        </div>
      </div>
    </div>
  );
}

function ErrorRow({ text }: { text: string }) {
  return (
    <div className="mt-1.5 flex items-start gap-2 rounded-md border border-danger-border bg-danger/10 px-2 py-1.5">
      <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-priority-urgent" />
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-xs leading-5 text-priority-urgent">
        {text}
      </span>
    </div>
  );
}

function renderPart(part: RunPart): ReactNode {
  switch (part.kind) {
    case "message":
      return <MessageBubble key={part.key} part={part} />;
    case "reasoning":
      return <ReasoningRow key={part.key} text={part.text} ts={part.timestamp} />;
    case "tool":
      return <ToolRow key={part.key} part={part} />;
    case "error":
      return <ErrorRow key={part.key} text={part.text} />;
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
  parts,
  status,
  errorText,
}: {
  parts: RunPart[];
  status: string | undefined;
  errorText?: string | null;
}) {
  const { t } = useI18n();

  if (parts.length === 0) {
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
      {parts.map(renderPart)}
      {status === "running" && (
        <div className="mt-3 flex items-center gap-2 pl-1 text-xs text-tool-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>{t("terminal.waiting")}</span>
        </div>
      )}
      {status === "completed" && (
        <div className="mt-4 border-t border-tool-border-strong pt-3 text-xs text-tool-muted">
          {t("terminal.completed")}
        </div>
      )}
      {status === "failed" && (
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

import {
  ArrowDown,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  FileText,
  Loader2,
  MessageCircle,
  PencilLine,
  Search,
  SendHorizonal,
  Square,
  Terminal,
  UserRound,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildActivityTimeline,
  type AgentActivityItem,
} from "@liaoran/shared/agent/activity";
import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import { agentRunAwaitsComment } from "@liaoran/shared";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import {
  formatCommand,
  getPureRenderer,
  getResultFormat,
  renderCustomResult,
  shouldFoldByDefault,
} from "@/components/agent/tools";
import { Link } from "react-router";
import {
  useAgentTaskDetail,
  useStopAgentTask,
} from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales";
import { isImeComposing } from "@/lib/keyboard";
import { useAgentTaskChat } from "@/hooks/use-agent-task-chat";
import {
  buildTimeline,
  extractProducedPath,
  formatStepTimestamp,
  isNearBottom,
  type AgentStepLog,
  type WorkspaceBinding,
} from "./agent-task-log-feed.helpers";

/** First line of a plan-gate blocked tool result (see the cloud's
 * plan-gated-tools.ts). Rendered as an upgrade card instead of the raw
 * model-facing directive text. */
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

function PlanUpgradeBlock({ feature }: { feature: string }) {
  const { t } = useI18n();
  const messageKey =
    PLAN_GATE_MESSAGE_KEYS[feature] ?? "agent.featureBlocked.message.generic";
  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted/40 px-3 py-2">
        <span className="min-w-0 flex-1 text-sm leading-6 text-foreground">
          {t(messageKey)}
        </span>
        <Link
          to="/settings/billing"
          onClick={(e) => e.stopPropagation()}
          className="inline-flex h-8 shrink-0 items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {t("agent.featureBlocked.action")}
        </Link>
      </div>
    </div>
  );
}

function ToolResultBlock({
  result,
  isError,
  toolName,
}: {
  result: string;
  isError: boolean;
  toolName?: string;
}) {
  const { colorizeLine, preserveFormatting } = getResultFormat(toolName);
  const lines = result.split("\n");

  return (
    <div>
      <pre
        className={`${
          preserveFormatting
            ? "whitespace-pre overflow-x-auto"
            : "whitespace-pre-wrap break-all"
        } ${
          isError ? "text-priority-urgent" : "text-tool-muted"
        }`}
      >
        {colorizeLine
          ? lines.map((line, i) => <div key={`${i}-${line}`}>{colorizeLine(line)}</div>)
          : result}
      </pre>
    </div>
  );
}

function ToolCallBlock({
  call,
  result,
  defaultExpanded,
  workspaceBinding,
  respectFoldByDefault = true,
}: {
  call: AgentStepLog;
  result?: AgentStepLog;
  defaultExpanded: boolean;
  workspaceBinding: WorkspaceBinding;
  respectFoldByDefault?: boolean;
}) {
  const { t } = useI18n();
  const customView = renderCustomResult(call, result);
  const resultText = result?.result ?? "";
  const hasResultOutput = Boolean(resultText && resultText !== "(no output)");
  const [expanded, setExpanded] = useState(
    respectFoldByDefault && shouldFoldByDefault(call.toolName)
      ? false
      : defaultExpanded,
  );
  const ts = formatStepTimestamp(call.timestamp);
  const planGateFeature = parsePlanGateFeature(resultText);
  const hasDetails = hasResultOutput || !!customView;
  const isError = resultText.startsWith("ERROR:");
  const producedPath = isError ? null : extractProducedPath(call);
  const showWorkspaceHint = !!producedPath;
  const commandText = formatCommand(call);
  const hasRegisteredCommand = Boolean(
    getPureRenderer(call.toolName)?.formatCommand,
  );

  // Per-tool-call binding, not the run-level one — so a write that
  // followed `set_workspace(null)` mid-turn shows a scratch chip even
  // if the overall run reports a project binding.
  const projectId = workspaceBinding.projectId;
  const projectName = workspaceBinding.projectName ?? projectId;
  const chipLabel = projectId
    ? `${t("terminal.workspaceTabProject")}: ${projectName}`
    : t("terminal.workspaceTab");
  const chipTitle = projectId
    ? `${t("terminal.fileSavedHintProject")} (${projectName})`
    : t("terminal.fileSavedHint");
  const chipClassName =
    "inline-flex shrink-0 items-center gap-1 rounded-full border border-success-border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-success-foreground hover:bg-success cursor-pointer";

  return (
    <div className="mt-2">
      <div
        role={hasDetails ? "button" : undefined}
        tabIndex={hasDetails ? 0 : undefined}
        className={`flex w-full select-text items-start gap-2 border-l-2 border-transparent text-left ${
          hasDetails ? "cursor-pointer" : "cursor-default"
        }`}
        onClick={() => {
          // Don't fire the toggle when the user is just selecting text:
          // a mousedown-drag-mouseup that crosses cells produces a click
          // with a non-collapsed selection. Letting it through would
          // collapse the panel mid-copy.
          if (!hasDetails) return;
          const sel = window.getSelection();
          if (sel && sel.toString().length > 0) return;
          setExpanded((v) => !v);
        }}
        onKeyDown={(e) => {
          if (!hasDetails) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        }}
      >
        <span className="select-none text-tool-muted">{ts}</span>
        <span className="select-none text-terminal-prompt">$</span>
        {!hasRegisteredCommand && call.toolName && (
          <span className="text-info-foreground">{call.toolName}</span>
        )}
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-all text-success-foreground">
          {commandText}
        </span>
        {showWorkspaceHint && producedPath && (
          <Link
            to={`/workspace?path=${encodeURIComponent(producedPath)}`}
            onClick={(e) => e.stopPropagation()}
            className={chipClassName}
            title={chipTitle}
          >
            <FileText className="h-3 w-3" />
            {chipLabel}
          </Link>
        )}
        {hasDetails &&
          (expanded ? (
            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-tool-muted" />
          ) : (
            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-tool-muted" />
          ))}
      </div>
      {/* Blocked-by-plan call: always-visible upgrade card. The raw
          output below keeps its normal expand/collapse behavior. */}
      {planGateFeature && <PlanUpgradeBlock feature={planGateFeature} />}
      {expanded && customView && <div className="mt-2">{customView}</div>}
      {expanded && !customView && result && hasResultOutput && (
        <ToolResultBlock
          result={resultText}
          isError={isError}
          toolName={call.toolName}
        />
      )}
      {expanded && !customView && result && !hasResultOutput && (
        <div className="text-tool-muted">(no output)</div>
      )}
    </div>
  );
}

function ThinkingLine({ entry }: { entry: AgentStepLog }) {
  const ts = formatStepTimestamp(entry.timestamp);
  const [expanded, setExpanded] = useState(false);
  const text = entry.text ?? "";
  const firstLine = text.split("\n")[0] ?? "";
  const hasMore = text.includes("\n") || firstLine.length < text.length;

  return (
    <div className="mt-2 flex items-baseline gap-2 border-l-2 border-thinking-border pl-3 text-thinking-foreground">
      <span className="select-none text-tool-muted">{ts}</span>
      <span className="shrink-0 select-none text-xs uppercase tracking-widest text-thinking-muted">
        thinking
      </span>
      <div className="min-w-0 flex-1">
        {expanded ? (
          <pre className="whitespace-pre-wrap break-words text-thinking-foreground">{text}</pre>
        ) : (
          <div className="truncate italic text-thinking-muted">
            {firstLine || "(thinking)"}
          </div>
        )}
        {hasMore && (
          <button
            type="button"
            className="mt-0.5 cursor-pointer text-xs uppercase tracking-wider text-thinking-muted hover:text-thinking-foreground"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "collapse" : "expand"}
          </button>
        )}
      </div>
    </div>
  );
}

function AgentOutputText({
  text,
  plainClassName,
  markdownClassName,
}: {
  text: string;
  plainClassName: string;
  markdownClassName: string;
}) {
  if (looksLikeMarkdown(text)) {
    return (
      <MarkdownViewer
        content={text}
        compact
        className={markdownClassName}
      />
    );
  }

  return <div className={plainClassName}>{text}</div>;
}

function TerminalLine({ entry }: { entry: AgentStepLog }) {
  const ts = formatStepTimestamp(entry.timestamp);

  if (entry.type === "text") {
    return (
      <div className="mt-3 mb-1 flex items-start gap-2 border-l-2 border-warning-border pl-3">
        <span className="select-none pt-0.5 text-tool-muted">{ts}</span>
        <div className="min-w-0 flex-1">
          <AgentOutputText
            text={entry.text ?? ""}
            plainClassName="whitespace-pre-wrap text-warning-foreground/90"
            markdownClassName="font-sans text-warning-foreground/90"
          />
        </div>
      </div>
    );
  }

  if (entry.type === "thinking") {
    return <ThinkingLine entry={entry} />;
  }

  if (entry.type === "error") {
    return (
      <div className="mt-2 flex items-baseline gap-2">
        <span className="select-none text-tool-muted">{ts}</span>
        <XCircle className="h-3 w-3 shrink-0 translate-y-0.5 text-danger-solid" />
        <span className="whitespace-pre-wrap text-priority-urgent">{entry.text}</span>
      </div>
    );
  }

  return null;
}

// The legacy LLM-IO/transcript panel was deleted along with the
// run-driver. Think persists messages in DO sqlite; useAgentChat
// streams them through buildTimeline into the activity feed below.

function activityToneClass(tone: AgentActivityItem["tone"]) {
  switch (tone) {
    case "discussion":
      return "border-discussion-border text-discussion-foreground";
    case "success":
      return "border-success-border text-success-foreground";
    case "warning":
      return "border-warning-border text-warning-foreground";
    case "danger":
      return "border-danger-border text-priority-urgent";
    default:
      return "border-border text-foreground";
  }
}

function ActivityIcon({
  activity,
  subtle = false,
}: {
  activity: AgentActivityItem;
  subtle?: boolean;
}) {
  const className = subtle
    ? "mt-0.5 h-3 w-3 shrink-0 text-tool-muted opacity-70"
    : "mt-0.5 h-3.5 w-3.5 shrink-0";
  switch (activity.kind) {
    case "user-message":
      return <UserRound className={className} />;
    case "agent-message":
      return <MessageCircle className={className} />;
    case "context":
      return <Search className={className} />;
    case "file-action":
      return <FileText className={className} />;
    case "task-action":
    case "comment-action":
      return <PencilLine className={className} />;
    case "error":
      return <XCircle className={className} />;
    default:
      return <CircleDashed className={className} />;
  }
}

function ActivityDetails({
  activity,
  defaultToolExpanded,
}: {
  activity: AgentActivityItem;
  defaultToolExpanded: boolean;
}) {
  return (
    <div className="mt-2 space-y-2">
      {activity.entries.map((entry) => {
        if (entry.type === "tool") {
          return (
            <div key={entry.key}>
              {/* The header's commandText already renders every arg —
                  the old RawToolArgs dump below it was a duplicate. */}
              <ToolCallBlock
                call={entry.call}
                result={entry.result}
                defaultExpanded={defaultToolExpanded}
                workspaceBinding={entry.workspaceBinding}
                respectFoldByDefault={false}
              />
            </div>
          );
        }
        if (entry.type === "log") {
          return <TerminalLine key={entry.key} entry={entry.entry} />;
        }
        return null;
      })}
    </div>
  );
}

function ActivityDescription({
  activity,
  className,
}: {
  activity: AgentActivityItem;
  className: string;
}) {
  if (!activity.description) return null;

  if (
    activity.kind === "agent-message" &&
    looksLikeMarkdown(activity.description)
  ) {
    return (
      <MarkdownViewer
        content={activity.description}
        compact
        className="mt-0.5 font-sans text-tool-muted"
      />
    );
  }

  return <div className={className}>{activity.description}</div>;
}

export function ActivityTimelineRow({
  activity,
  defaultToolExpanded = true,
}: {
  activity: AgentActivityItem;
  defaultToolExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const toneClass = activityToneClass(activity.tone);
  const ts = formatStepTimestamp(activity.timestamp);
  const canExpand = activity.isExpandable && activity.entries.length > 0;
  // A plan-gate block inside this activity must stay visible even when
  // the details are collapsed — the upgrade prompt is for the user,
  // and "View details" is exactly what they won't click.
  let planGateFeature: string | null = null;
  for (const entry of activity.entries) {
    if (entry.type !== "tool") continue;
    planGateFeature = parsePlanGateFeature(entry.result?.result ?? "");
    if (planGateFeature) break;
  }
  const isSubtleActivity =
    canExpand && activity.tone !== "danger" && activity.tone !== "warning";
  const rowToneClass = isSubtleActivity ? "border-border/60" : toneClass;
  const titleClassName = isSubtleActivity
    ? "min-w-0 truncate text-[11px] font-normal leading-4 text-tool-muted opacity-80"
    : "min-w-0 truncate text-sm font-medium text-foreground";
  const descriptionClassName = isSubtleActivity
    ? "shrink-0 whitespace-nowrap text-[11px] leading-4 text-tool-muted opacity-60"
    : "mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 text-tool-muted";
  const detailsButtonClassName = isSubtleActivity
    ? "inline-flex shrink-0 items-center gap-0.5 text-[11px] font-normal leading-4 text-tool-muted opacity-70 hover:opacity-100"
    : "inline-flex shrink-0 items-center gap-1 text-xs font-medium text-tool-muted hover:text-foreground";
  const detailsIconClassName = isSubtleActivity ? "h-3 w-3" : "h-3.5 w-3.5";
  const timestampClassName = isSubtleActivity
    ? "select-none pt-0.5 text-[10px] leading-4 text-tool-muted opacity-60"
    : "select-none pt-0.5 text-xs text-tool-muted";

  return (
    <div className={`mt-3 border-l-2 pl-3 ${rowToneClass}`}>
      <div className="flex items-start gap-2">
        <span className={timestampClassName}>{ts}</span>
        <ActivityIcon activity={activity} subtle={isSubtleActivity} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <div className={titleClassName}>{activity.title}</div>
            {isSubtleActivity && activity.description && (
              <>
                <span
                  className="shrink-0 text-[10px] leading-4 text-tool-muted opacity-50"
                  aria-hidden="true"
                >
                  ·
                </span>
                <span className={descriptionClassName}>
                  {activity.description}
                </span>
              </>
            )}
            {canExpand && (
              <button
                type="button"
                className={detailsButtonClassName}
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
              >
                {expanded ? (
                  <ChevronDown className={detailsIconClassName} />
                ) : (
                  <ChevronRight className={detailsIconClassName} />
                )}
                <span className="whitespace-nowrap">
                  {expanded ? "Hide details" : "View details"}
                </span>
              </button>
            )}
          </div>
          {!isSubtleActivity && activity.description && (
            <ActivityDescription
              activity={activity}
              className={descriptionClassName}
            />
          )}
        </div>
      </div>
      {/* Collapsed: surface the upgrade card at row level (the
          expanded details render their own copy inside the blocked
          tool call). */}
      {!expanded && planGateFeature && (
        <PlanUpgradeBlock feature={planGateFeature} />
      )}
      {expanded && canExpand && (
        <ActivityDetails
          activity={activity}
          defaultToolExpanded={defaultToolExpanded || expanded}
        />
      )}
    </div>
  );
}

interface AgentTaskLogFeedProps {
  agentTaskId: string;
  /** Show the composer when the run is active (status: running/pending). */
  showInput?: boolean;
  /** Show the composer when the run is finished (sends a new turn). */
  allowChatAgain?: boolean;
  className?: string;
  defaultToolExpanded?: boolean;
  showJumpToEnd?: boolean;
}

export function AgentTaskLogFeed({
  agentTaskId,
  showInput = false,
  allowChatAgain = false,
  className = "",
  defaultToolExpanded = false,
  showJumpToEnd = false,
}: AgentTaskLogFeedProps) {
  const { t } = useI18n();
  const { messages, isStreaming, sendMessage, stop: stopChat } =
    useAgentTaskChat(agentTaskId);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputAgentTaskIdRef = useRef(agentTaskId);
  const [inputValue, setInputValue] = useState("");
  const [isAwayFromBottom, setIsAwayFromBottom] = useState(false);

  // Stable timestamp cache — first time we see a key (message id + part
  // index + role), record the wall clock; on subsequent renders return
  // the cached value. Without this every streaming chunk would refresh
  // the displayed time on every prior entry.
  const stampCacheRef = useRef<Map<string, string>>(new Map());
  const stamp = useCallback((key: string) => {
    const cache = stampCacheRef.current;
    let value = cache.get(key);
    if (!value) {
      value = new Date().toISOString();
      cache.set(key, value);
    }
    return value;
  }, []);

  const { data: detail } = useAgentTaskDetail(agentTaskId);
  const status = detail?.status;
  const taskId = detail?.taskId ?? null;
  const stop = useStopAgentTask();
  const dbActive = status === "running" || status === "pending";
  // The DB row reaches "completed" when LiaoranTaskAgent's onChatResponse
  // fires, which can lag a beat behind the live chunk stream. Treat the
  // run as active while either side says so.
  const isActive = dbActive || isStreaming;
  // A task-bound run parked in "discussion" (waiting for the user's
  // reply) stays closable — Cancel concludes it as "completed"
  // server-side. agent-chat is excluded: discussion is its normal open
  // state and closing goes through the explicit End-chat button.
  const isWaitingReply = agentRunAwaitsComment({
    status: status ?? "",
    kind: detail?.kind ?? "",
  });
  // One boolean drives everything cancel-related: button visibility
  // (with isActive), label, and the calm non-destructive styling.
  const stopLabel = isWaitingReply ? t("common.cancel") : t("terminal.stop");

  if (inputAgentTaskIdRef.current !== agentTaskId) {
    inputAgentTaskIdRef.current = agentTaskId;
    setInputValue("");
  }

  // The composer routes through chat.sendMessage in all cases. During
  // an active turn Think queues the new message into the next inference
  // step (messageConcurrency: "queue"); after a turn it triggers a
  // fresh turn on the same DO. Never disable the input while streaming
  // — steering a running agent is the whole point, and isStreaming is
  // true for the entire turn (observers get the server's streaming
  // state too since the agents-SDK alignment).
  const canSend = (showInput || allowChatAgain) && !!agentTaskId;
  const showComposer = canSend;
  const localizedAgentName = t("brand.agentName");
  const agentDisplayName = localizeDefaultAgentName(
    detail?.agentName,
    localizedAgentName,
  );

  // Single ordered walk over /get-messages output. Every renderable row
  // (user bubble, agent comment bubble, assistant text, tool block)
  // comes from this one pass — no cross-stream merge, no timestamp sort.
  const timelineEntries = useMemo(
    () =>
      buildTimeline(messages, stamp, {
        agentName: agentDisplayName ?? "agent",
        taskId,
        // Seed with the run's currently effective binding. The walk
        // overwrites this the moment it hits a `set_workspace` result,
        // so the seed only matters for tool entries that appear before
        // any set_workspace call in the visible history (typical when
        // no set_workspace has fired — detail.workspaceProjectId
        // matches the task.projectId fallback exactly).
        initialWorkspaceBinding: {
          projectId: detail?.workspaceProjectId ?? null,
          projectName: detail?.workspaceProjectName ?? null,
        },
      }),
    [
      agentDisplayName,
      detail?.workspaceProjectId,
      detail?.workspaceProjectName,
      messages,
      stamp,
      taskId,
    ],
  );
  const activityEntries = useMemo(
    () =>
      buildActivityTimeline(timelineEntries, {
        agentName: agentDisplayName ?? undefined,
        fullAgentMessages: true,
      }),
    [agentDisplayName, timelineEntries],
  );
  const totalCount = activityEntries.length;

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    setIsAwayFromBottom(false);
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setIsAwayFromBottom(!isNearBottom(el));
  }, []);

  // Auto-scroll on new entries unless the user scrolled up.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (isAwayFromBottom) return;
    el.scrollTop = el.scrollHeight;
  }, [isAwayFromBottom, totalCount, status]);

  useEffect(() => {
    if (showComposer && inputRef.current) {
      inputRef.current.focus();
    }
  }, [showComposer]);

  function handleSend() {
    const text = inputValue.trim();
    if (!text || !canSend) return;
    void sendMessage({ text });
    setInputValue("");
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (isImeComposing(e)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <div className={`relative flex min-h-0 flex-col overflow-hidden ${className}`.trim()}>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-3 font-mono text-sm leading-relaxed"
      >
        {activityEntries.length === 0 ? (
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
              {canSend && (
                <p className="mt-2 font-mono text-xs text-tool-muted">
                  {t("terminal.inputHint")}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div>
            {activityEntries.map((activity) => (
              <ActivityTimelineRow
                key={activity.key}
                activity={activity}
                defaultToolExpanded={defaultToolExpanded}
              />
            ))}
            {status === "running" && (
              <div className="mt-3 flex items-center gap-2 pl-3 text-xs text-tool-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Working…</span>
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
                {detail?.error && (
                  <pre className="mt-1 whitespace-pre-wrap break-all text-priority-urgent/90">
                    {detail.error}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {showJumpToEnd && isAwayFromBottom && (
        <div
          className={`pointer-events-none absolute right-4 z-10 ${
            showComposer ? "bottom-19" : "bottom-4"
          }`}
        >
          <Button
            type="button"
            size="sm"
            className="pointer-events-auto h-8 gap-1.5 rounded-full border border-terminal-floating-border bg-terminal-floating px-3 text-xs text-terminal-floating-foreground shadow-lg hover:bg-terminal-floating-hover"
            onClick={() => scrollToBottom()}
          >
            <ArrowDown className="h-3.5 w-3.5" />
            {t("terminal.jumpToLatest")}
          </Button>
        </div>
      )}

      {showComposer && (
        <div className="shrink-0 border-t border-border bg-card px-4 py-3">
          {isActive || isWaitingReply ? (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {status === "running" && (
                <Badge variant="default" className="gap-1 font-mono text-xs">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  running
                </Badge>
              )}
              {status === "pending" && (
                <Badge variant="outline" className="gap-1 font-mono text-xs">
                  pending
                </Badge>
              )}
              {isWaitingReply && (
                <Badge variant="outline" className="gap-1 font-mono text-xs">
                  <MessageCircle className="h-3 w-3" />
                  {t("agentTask.status.discussion")}
                </Badge>
              )}
              <Button
                // Cancelling a parked "waiting for reply" run is a
                // calm, expected action — not the red emergency brake
                // that interrupting a live inference is.
                variant={isWaitingReply ? "outline" : "destructive"}
                size="sm"
                className="h-7 gap-1.5 font-mono text-xs sm:ml-auto"
                onClick={() => {
                  // stopChat() aborts the WS stream client-side; the
                  // mutation flips the DB row off "running" so the
                  // status badge stops lying. The /stop route handles
                  // taskless runs (chats) — drop the previous taskId
                  // guard which silently no-op'd this for agent-chat.
                  stopChat();
                  stop.mutate({ agentTaskId, taskId: taskId ?? null });
                }}
                disabled={stop.isPending}
              >
                <Square className="h-3 w-3" />
                {stop.isPending ? t("terminal.stopping") : stopLabel}
              </Button>
            </div>
          ) : (
            <p className="mb-2 font-mono text-xs text-tool-muted">
              {t("terminal.chatAgainHint")}
            </p>
          )}
          <div className="relative flex items-center gap-2">
            <span className="select-none font-mono text-sm text-terminal-accent">
              {">"}
            </span>
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                isActive
                  ? t("terminal.inputPlaceholder")
                  : t("terminal.chatAgainPlaceholder")
              }
              className="flex-1 bg-transparent font-mono text-sm text-tool-foreground outline-none placeholder:text-tool-muted"
            />
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-terminal-accent hover:text-terminal-command"
              onClick={handleSend}
              disabled={!inputValue.trim()}
            >
              <SendHorizonal className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

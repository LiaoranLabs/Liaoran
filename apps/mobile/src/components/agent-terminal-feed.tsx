// Mobile renderer for AgentActivityItem[] produced by buildActivityTimeline.
// Raw tool calls remain available inside per-row details.
import {
  type AgentActivityItem,
  type AgentActivitySourceEntry,
} from "@liaoran/shared/agent/activity";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import {
  formatCommand,
  shouldFoldByDefault,
} from "@liaoran/shared/agent/tool-format";
import {
  type AgentStepLog,
  formatStepTimestamp,
} from "@liaoran/shared/agent/timeline";
import {
  formatFileReadText,
  formatSandboxExecText,
  isGtdResult,
  isTextResult,
  parseFileReadResult,
  parseSandboxExecResult,
  parseToolEnvelope,
  stripAnsi,
  type GtdToolResult,
  type ToolError,
} from "@liaoran/shared/agent/tool-results";
import { formatByteSize } from "@liaoran/shared";
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  FileText,
  MessageCircle,
  PencilLine,
  Search,
  UserRound,
  XCircle,
} from "lucide-react-native";
import type {
  PlanItem,
  RunPart,
  ToolStatus,
} from "@liaoran/shared/agent/run-view";
import { router } from "expo-router";
import { type ReactNode, memo, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useI18n, type TranslateFn } from "../lib/i18n";
import { useAgents } from "../lib/use-agents";
import { requestBillingPlans } from "../stores/billing-ui";
import { MarkdownViewer } from "./markdown-viewer";
import { Icon as UiIcon } from "./ui/icon";

type ActivityLogEntry = Extract<AgentActivitySourceEntry, { type: "log" }>["entry"];

function compactTimestamp(ts: string): string {
  return ts.length >= 5 ? ts.slice(0, 5) : ts;
}

function Timestamp({
  ts,
  className = "",
}: {
  ts: string;
  className?: string;
}) {
  return (
    <Text className={`text-terminal-muted text-[10px] font-mono ${className}`}>
      {compactTimestamp(ts)}
    </Text>
  );
}

function MessageBody({
  text,
  textClassName,
  markdownClassName,
}: {
  text: string;
  textClassName: string;
  markdownClassName?: string;
}) {
  if (looksLikeMarkdown(text)) {
    return (
      <MarkdownViewer
        text={text}
        className={markdownClassName}
        textClassName={textClassName}
      />
    );
  }

  return (
    <Text className={textClassName} selectable>
      {text}
    </Text>
  );
}

function LogRow({ entry }: { entry: ActivityLogEntry }) {
  const { t } = useI18n();
  const ts = formatStepTimestamp(entry.timestamp);
  const text = entry.text ?? "";
  if (entry.type === "text") {
    return (
      <View className="mt-2 ml-3 pl-2 border-l-2 border-warning-border">
        <View className="flex-row items-baseline gap-2 mt-1">
          <Timestamp ts={ts} />
          <Text className="text-warning-foreground text-[10px] font-medium tracking-wide">
            {t("brand.agentName")}
          </Text>
        </View>
        <MessageBody
          text={text}
          textClassName="text-warning-foreground text-sm leading-5"
          markdownClassName="mt-1"
        />
      </View>
    );
  }
  if (entry.type === "error") {
    return (
      <View className="mt-2 ml-3 pl-2 flex-row items-start gap-2">
        <UiIcon
          as={XCircle}
          className="mt-0.5 text-danger-foreground"
          size={14}
        />
        <Text className="text-danger-foreground text-sm flex-1" selectable>
          {entry.text ?? ""}
        </Text>
      </View>
    );
  }
  return null;
}

const KV_KEY_PATTERN =
  /^(id|status|assignee|assigned|labels|contexts|priority|energy|due|project|blocker reason|blockedBy|blocks|title|view|created|updated)$/i;

function colorizeResultLine(line: string): ReactNode {
  if (/^[─═]{2,}/.test(line)) {
    return <Text className="text-thinking-foreground font-semibold">{line}</Text>;
  }
  if (/^#{1,3}\s+/.test(line)) {
    return <Text className="text-discussion-foreground font-semibold">{line}</Text>;
  }
  if (line.startsWith("✔")) {
    return <Text className="text-success-foreground">{line}</Text>;
  }
  if (line.includes("✖")) {
    return <Text className="text-danger-foreground">{line}</Text>;
  }
  const headlineMatch = line.match(
    /^(Updated|Created|Assigned|Posted|No matching|No projectId|Task .* not found|Project .* not found|Refusing|Failed)/,
  );
  if (headlineMatch) {
    const isError =
      line.startsWith("Refusing") || line.startsWith("Failed");
    return (
      <Text className={isError ? "text-danger-foreground" : "text-success-foreground"}>
        {line}
      </Text>
    );
  }
  const kvMatch = line.match(/^(\s*)([\w ]+):\s*(.*)$/);
  if (kvMatch && KV_KEY_PATTERN.test(kvMatch[2].trim())) {
    return (
      <Text>
        <Text>{kvMatch[1]}</Text>
        <Text className="text-muted-foreground/70">{kvMatch[2]}:</Text>
        <Text className="text-muted-foreground"> {kvMatch[3]}</Text>
      </Text>
    );
  }
  const checklistMatch = line.match(/^(\s*-\s+\[)([^\]]+)(\]\s+)(.+)$/);
  if (checklistMatch) {
    return (
      <Text>
        <Text className="text-muted-foreground/70">{checklistMatch[1]}</Text>
        <Text className="text-warning-foreground">{checklistMatch[2]}</Text>
        <Text className="text-muted-foreground/70">{checklistMatch[3]}</Text>
        <Text className="text-foreground">{checklistMatch[4]}</Text>
      </Text>
    );
  }
  const bulletMatch = line.match(/^(\s*-\s+)(.+)$/);
  if (bulletMatch) {
    return (
      <Text>
        <Text className="text-muted-foreground/70">{bulletMatch[1]}</Text>
        <Text className="text-muted-foreground">{bulletMatch[2]}</Text>
      </Text>
    );
  }
  return <Text className="text-muted-foreground">{line}</Text>;
}

const ToolResultBody = memo(function ToolResultBody({
  resultText,
  isError,
  toolName,
}: {
  resultText: string;
  isError: boolean;
  toolName?: string;
}) {
  // The fallback body for non-carded tools: sandbox exec + file reads
  // render as their readable text; everything else is already plain
  // text. GTD results are handled by the structured cards upstream, not
  // here. File reads gate on the tool name so another tool's payload
  // can't be misparsed by shape.
  const displayText = useMemo(() => {
    if (toolName === "read") {
      // read is enveloped ({ ok, data }) — unwrap before parsing.
      const src = parseToolEnvelope(resultText)?.data ?? resultText;
      const read = parseFileReadResult(src);
      if (read) return formatFileReadText(read);
    }
    // sandbox is enveloped — unwrap before parsing the exec result.
    const exec = parseSandboxExecResult(
      parseToolEnvelope(resultText)?.data ?? resultText,
    );
    return exec ? formatSandboxExecText(exec) : resultText;
  }, [resultText, toolName]);
  const lines = useMemo(() => displayText.split("\n"), [displayText]);
  return (
    <View className="mt-1 rounded-md border border-border bg-muted px-3 py-2">
      {lines.map((line, i) => (
        <Text
          key={i}
          className={`text-xs leading-5 ${isError ? "text-danger-foreground" : ""}`}
          selectable
        >
          {isError ? line : colorizeResultLine(line)}
        </Text>
      ))}
    </View>
  );
});

/** First line of a plan-gate blocked tool result (see the cloud's
 * plan-gated-tools.ts). Rendered as an upgrade card, mirroring the web
 * terminal feed. */
const PLAN_GATE_BLOCK_MARKER = "[plan-upgrade-required]";

type MessageKey = Parameters<TranslateFn>[0];

const PLAN_GATE_MESSAGE_KEYS: Record<string, MessageKey> = {
  webAccess: "agent.featureBlocked.message.webAccess",
  codeExecution: "agent.featureBlocked.message.codeExecution",
  skills: "agent.featureBlocked.message.skills",
};

function parsePlanGateFeature(result: string): string | null {
  if (!result.startsWith(PLAN_GATE_BLOCK_MARKER)) return null;
  const firstLine = result.split("\n", 1)[0] ?? "";
  return /feature=([\w-]+)/.exec(firstLine)?.[1] ?? "generic";
}

function PlanUpgradeCard({ feature }: { feature: string }) {
  const { t } = useI18n();
  const messageKey =
    PLAN_GATE_MESSAGE_KEYS[feature] ?? "agent.featureBlocked.message.generic";
  return (
    <View className="mt-2 flex-row flex-wrap items-center gap-3 rounded-md border border-border bg-muted/40 px-3 py-2">
      <Text
        className="flex-1 min-w-0 text-foreground text-sm leading-5"
        selectable
      >
        {t(messageKey)}
      </Text>
      <Pressable
        onPress={() => {
          requestBillingPlans();
          router.push("/settings/billing");
        }}
        className="h-8 shrink-0 items-center justify-center rounded-md bg-primary px-3 active:opacity-80"
      >
        <Text className="text-primary-foreground text-sm font-medium">
          {t("agent.featureBlocked.action")}
        </Text>
      </Pressable>
    </View>
  );
}

function ToolCallDetail({
  call,
  result,
  defaultExpanded,
}: {
  call: AgentStepLog;
  result?: AgentStepLog;
  defaultExpanded: boolean;
}) {
  const resultText = result?.result ?? "";
  const hasResultOutput =
    Boolean(resultText) && resultText !== "(no output)";
  const isError = resultText.startsWith("ERROR:");
  const planGateFeature = parsePlanGateFeature(resultText);
  const [expanded, setExpanded] = useState(() =>
    shouldFoldByDefault(call.toolName) ? false : defaultExpanded,
  );
  const command = formatCommand(call);

  return (
    <View className="mt-2">
      <Pressable
        onPress={() => {
          if (!hasResultOutput) return;
          setExpanded((v) => !v);
        }}
        className="flex-row items-start gap-2 active:opacity-80"
      >
        <Text className="text-muted-foreground text-xs font-mono mt-0.5">
          {call.toolName ?? "tool"}
        </Text>
        <Text
          className="text-muted-foreground text-xs font-mono mt-0.5 flex-1"
          selectable
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {command}
        </Text>
        <Timestamp
          ts={formatStepTimestamp(call.timestamp)}
          className="mt-1 shrink-0"
        />
        {hasResultOutput &&
          (expanded ? (
            <UiIcon
              as={ChevronDown}
              className="mt-0.5 text-muted-foreground"
              size={14}
            />
          ) : (
            <UiIcon
              as={ChevronRight}
              className="mt-0.5 text-muted-foreground"
              size={14}
            />
          ))}
      </Pressable>
      {/* Blocked-by-plan call: always-visible upgrade card; the raw
          output keeps its normal expand behavior. */}
      {planGateFeature && <PlanUpgradeCard feature={planGateFeature} />}
      {expanded && hasResultOutput && (
        <ToolResultBody
          resultText={resultText}
          isError={isError}
          toolName={call.toolName}
        />
      )}
      {expanded && result && !hasResultOutput && (
        <Text className="text-muted-foreground/60 text-xs mt-1">
          (no output)
        </Text>
      )}
    </View>
  );
}

function activityToneClass(tone: AgentActivityItem["tone"]) {
  switch (tone) {
    case "discussion":
      return "border-discussion-border";
    case "success":
      return "border-success-border";
    case "warning":
      return "border-warning-border";
    case "danger":
      return "border-danger-border";
    default:
      return "border-border";
  }
}

function activityIconClass(
  activity: AgentActivityItem,
  subtle: boolean,
): string {
  if (subtle) return "text-muted-foreground";
  switch (activity.tone) {
    case "danger":
      return "text-danger-foreground";
    case "success":
      return "text-success-foreground";
    case "discussion":
      return "text-discussion-foreground";
    default:
      return "text-muted-foreground";
  }
}

function ActivityIcon({
  activity,
  subtle = false,
}: {
  activity: AgentActivityItem;
  subtle?: boolean;
}) {
  const iconClass = activityIconClass(activity, subtle);
  const size = subtle ? 12 : 14;
  switch (activity.kind) {
    case "user-message":
      return <UiIcon as={UserRound} className={iconClass} size={size} />;
    case "agent-message":
      return <UiIcon as={MessageCircle} className={iconClass} size={size} />;
    case "context":
      return <UiIcon as={Search} className={iconClass} size={size} />;
    case "file-action":
      return <UiIcon as={FileText} className={iconClass} size={size} />;
    case "task-action":
    case "comment-action":
      return <UiIcon as={PencilLine} className={iconClass} size={size} />;
    case "error":
      return <UiIcon as={XCircle} className={iconClass} size={size} />;
    default:
      return <UiIcon as={CircleDashed} className={iconClass} size={size} />;
  }
}

function ActivityDetails({ activity }: { activity: AgentActivityItem }) {
  return (
    <View className="mt-2 gap-2">
      {activity.entries.map((entry) => {
        if (entry.type === "tool") {
          return (
            <ToolCallDetail
              key={entry.key}
              call={entry.call}
              result={entry.result}
              defaultExpanded={false}
            />
          );
        }
        if (entry.type === "log") {
          return <LogRow key={entry.key} entry={entry.entry} />;
        }
        return null;
      })}
    </View>
  );
}

// ── Redesigned feed: renders the shared RunView typed parts ──────────
// (message · reasoning · tool · error). Reuses the tool-detail /
// message / plan-gate renderers above; adds the status state-machine.

function RunStatusIcon({ status }: { status: ToolStatus }) {
  if (status === "running") return <ActivityIndicator size="small" />;
  // Success is the norm — a subtle neutral dot, not a check on every row.
  if (status === "done")
    return <View className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />;
  if (status === "error")
    return <UiIcon as={XCircle} className="text-danger-foreground" size={14} />;
  return (
    <UiIcon as={CircleDashed} className="text-muted-foreground" size={14} />
  );
}

/** Structured task_update card — the RN twin of the web terminal's
 * card. The tool row already names the task, so the card is just the
 * outcome: an optional note plus the changed fields as
 * `label · before → after` rows. */
function RunTaskUpdateCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_update" }>;
}) {
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      {payload.note ? (
        <View className="border-b border-border px-3 py-2">
          <Text className="text-xs leading-5 text-foreground" selectable>
            {payload.note}
          </Text>
        </View>
      ) : null}
      {payload.changes.length > 0 ? (
        payload.changes.map((c, i) => (
          <View
            key={c.field}
            className={`flex-row gap-3 px-3 py-2 ${i > 0 ? "border-t border-border" : ""}`}
          >
            <Text className="w-24 shrink-0 text-xs font-semibold uppercase text-muted-foreground">
              {c.label}
            </Text>
            <View className="flex-1">
              {c.before && c.before !== c.after ? (
                <Text className="text-xs leading-5" selectable>
                  <Text className="text-muted-foreground line-through">
                    {c.before}
                  </Text>
                  <Text className="text-muted-foreground">{"  →  "}</Text>
                  <Text className="text-foreground">{c.after}</Text>
                </Text>
              ) : (
                <Text
                  className="text-xs leading-5 text-foreground"
                  selectable
                >
                  {c.after}
                </Text>
              )}
            </View>
          </View>
        ))
      ) : (
        <View className="px-3 py-2">
          <Text className="text-xs text-muted-foreground">
            No fields changed.
          </Text>
        </View>
      )}
    </View>
  );
}

/** How many trailing comments a card shows inline; the rest stay in the
 * faithful "What the agent read" text. */
const MAX_CARD_COMMENTS = 5;

/** Drop values not worth a field slot — nullish, blank, or the strings
 * "null"/"undefined" that leak in from serialized payloads. */
function cleanFieldValue(v: string | null | undefined): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s && s !== "null" && s !== "undefined" ? s : null;
}

/** Structured task_view card — compact state readout, the RN twin of
 * the web card: fields packed inline, then description / attachments /
 * comments as light sub-sections. Resolves project/assignee ids to
 * names via the same hooks the task list uses. */
function RunTaskViewCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_view" }>;
}) {
  const { data: projects } = useProjects(true);
  const { data: agents } = useAgents();
  const t = payload.task;
  const fields: Array<{ label: string; value: string }> = [];
  const push = (label: string, v: string | null | undefined) => {
    const value = cleanFieldValue(v);
    if (value) fields.push({ label, value });
  };
  push("Status", t.status);
  push("Priority", t.priority);
  push("Energy", t.energyLevel);
  push("Due", t.dueDate ? t.dueDate.slice(0, 10) : null);
  push(
    "Project",
    t.projectId
      ? (projects?.find((p) => p.id === t.projectId)?.name ?? t.projectId)
      : null,
  );
  push(
    "Assignee",
    t.assigneeId
      ? (agents?.find((a) => a.id === t.assigneeId)?.name ?? t.assigneeId)
      : null,
  );
  push("Blocker", t.blockerReason);

  const shownComments = payload.comments.slice(-MAX_CARD_COMMENTS);
  const hiddenComments = payload.comments.length - shownComments.length;

  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      {fields.length > 0 ? (
        <View className="flex-row flex-wrap gap-x-4 gap-y-1.5 px-3 py-2.5">
          {fields.map((f) => (
            <View key={f.label} className="flex-row items-baseline gap-1.5">
              <Text className="text-[10px] font-medium uppercase text-muted-foreground">
                {f.label}
              </Text>
              <Text className="text-xs leading-5 text-foreground" selectable>
                {f.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {t.description ? (
        <View className="border-t border-border px-3 py-2">
          <Text className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            Description
          </Text>
          <Text className="text-xs leading-5 text-foreground" selectable>
            {t.description}
          </Text>
        </View>
      ) : null}
      {payload.attachments.length > 0 ? (
        <View className="border-t border-border px-3 py-2">
          <Text className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            Attachments ({payload.attachments.length})
          </Text>
          {payload.attachments.map((a, i) => (
            <Text
              key={i}
              className="text-xs leading-5 text-foreground"
              selectable
            >
              {a.title || a.path || "(untitled)"}
              {a.path ? ` — ${a.path}` : ""}
            </Text>
          ))}
        </View>
      ) : null}
      {payload.comments.length > 0 ? (
        <View className="border-t border-border px-3 py-2">
          <Text className="mb-1.5 text-xs font-semibold uppercase text-muted-foreground">
            {payload.comments.length} comment
            {payload.comments.length > 1 ? "s" : ""}
          </Text>
          {hiddenComments > 0 ? (
            <Text className="mb-1.5 text-xs text-muted-foreground">
              + {hiddenComments} earlier — full thread under "What the agent
              read"
            </Text>
          ) : null}
          <View className="gap-2">
            {shownComments.map((c, i) => (
              <View key={i}>
                <Text className="text-xs text-muted-foreground">
                  {c.author} · {c.createdAt.replace("T", " ").slice(0, 16)}
                </Text>
                <Text
                  className="text-xs leading-5 text-foreground"
                  selectable
                >
                  {c.text}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** tasks_list — compact rows: status · title · (project · due · prio). */
function RunTasksListCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "tasks_list" }>;
}) {
  const { data: projects } = useProjects(true);
  const tasks = payload.tasks;
  const filterBits: string[] = [];
  if (payload.filters.view) filterBits.push(payload.filters.view);
  if (payload.filters.status) filterBits.push(payload.filters.status);
  const header = `${payload.total} task${payload.total === 1 ? "" : "s"}${
    filterBits.length ? ` · ${filterBits.join(" / ")}` : ""
  }${payload.total > tasks.length ? ` · showing ${tasks.length}` : ""}`;
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-[10px] font-medium uppercase text-muted-foreground">
          {header}
        </Text>
      </View>
      {tasks.length > 0 ? (
        tasks.map((t, i) => {
          const meta = [
            t.projectId
              ? (projects?.find((p) => p.id === t.projectId)?.name ??
                t.projectId.slice(0, 8))
              : null,
            t.dueDate ? t.dueDate.slice(5, 10) : null,
            cleanFieldValue(t.priority),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <View
              key={t.id}
              className={`flex-row items-center gap-2 px-3 py-1.5 ${i > 0 ? "border-t border-border" : ""}`}
            >
              <Text
                className="w-14 shrink-0 text-[10px] font-medium uppercase text-muted-foreground"
                numberOfLines={1}
              >
                {t.status}
              </Text>
              <Text
                className="flex-1 text-xs leading-5 text-foreground"
                numberOfLines={1}
              >
                {t.title}
              </Text>
              {meta ? (
                <Text
                  className="shrink-0 text-xs text-muted-foreground"
                  numberOfLines={1}
                >
                  {meta}
                </Text>
              ) : null}
            </View>
          );
        })
      ) : (
        <View className="px-3 py-2">
          <Text className="text-xs text-muted-foreground">No tasks match.</Text>
        </View>
      )}
    </View>
  );
}

/** projects_list — compact rows: name · dir. */
function RunProjectsListCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "projects_list" }>;
}) {
  const projects = payload.projects;
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-[10px] font-medium uppercase text-muted-foreground">
          {projects.length} project{projects.length === 1 ? "" : "s"}
          {payload.includeArchived ? " · incl. archived" : ""}
        </Text>
      </View>
      {projects.length > 0 ? (
        projects.map((p, i) => (
          <View
            key={p.id}
            className={`flex-row items-center gap-2 px-3 py-1.5 ${i > 0 ? "border-t border-border" : ""}`}
          >
            <Text
              className="flex-1 text-xs leading-5 text-foreground"
              numberOfLines={1}
            >
              {p.name}
              {p.archived ? "  archived" : ""}
            </Text>
            {p.dir ? (
              <Text
                className="shrink-0 text-xs text-muted-foreground"
                numberOfLines={1}
              >
                {p.dir}
              </Text>
            ) : null}
          </View>
        ))
      ) : (
        <View className="px-3 py-2">
          <Text className="text-xs text-muted-foreground">No projects.</Text>
        </View>
      )}
    </View>
  );
}

/** task_create — the resulting status (+ parent, for a subtask). */
function RunTaskCreateCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_create" }>;
}) {
  const fields: Array<{ label: string; value: string }> = [];
  const status = cleanFieldValue(payload.task.status);
  if (status) fields.push({ label: "Status", value: status });
  if (payload.task.parentTaskId)
    fields.push({
      label: "Parent",
      value: payload.task.parentTaskId.slice(0, 8),
    });
  if (fields.length === 0) return null;
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="flex-row flex-wrap gap-x-4 gap-y-1.5 px-3 py-2.5">
        {fields.map((f) => (
          <View key={f.label} className="flex-row items-baseline gap-1.5">
            <Text className="text-[10px] font-medium uppercase text-muted-foreground">
              {f.label}
            </Text>
            <Text className="text-xs leading-5 text-foreground">{f.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** task_assign — one line: assigned agent + run id. */
function RunTaskAssignCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_assign" }>;
}) {
  const { data: agents } = useAgents();
  const agentName =
    agents?.find((a) => a.id === payload.agentId)?.name ??
    payload.agentId.slice(0, 8);
  return (
    <View className="mt-1 rounded-md border border-border bg-muted px-3 py-2">
      <Text className="text-xs leading-5 text-foreground" selectable>
        Assigned to <Text className="font-medium">{agentName}</Text>
        <Text className="text-muted-foreground">
          {" "}
          · run {payload.agentTaskId.slice(0, 8)}
        </Text>
      </Text>
    </View>
  );
}

/** task_comment — the posted comment body. */
function RunTaskCommentCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_comment" }>;
}) {
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-[10px] font-medium uppercase text-muted-foreground">
          {payload.author} · {payload.createdAt.replace("T", " ").slice(0, 16)}
        </Text>
      </View>
      <Text className="px-3 py-2 text-xs leading-5 text-foreground" selectable>
        {payload.text}
      </Text>
    </View>
  );
}

/** project_view — project pulse: dir + task counts, description, per-
 * status task previews, project-wide attachments. RN twin of the web
 * card. */
function RunProjectViewCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "project_view" }>;
}) {
  const p = payload;
  const fields: Array<{ label: string; value: string }> = [];
  if (p.dir) fields.push({ label: "Dir", value: p.dir });
  fields.push({
    label: "Tasks",
    value: `${p.counts.total} · ${p.counts.open} open · ${p.counts.done} done · ${p.counts.archived} archived`,
  });
  const previewSection = (
    label: string,
    shown: Array<{ id: string; title: string; status: string }>,
    total: number,
  ) =>
    shown.length > 0 ? (
      <View className="border-t border-border py-1">
        <Text className="px-3 py-1 text-[10px] font-medium uppercase text-muted-foreground">
          {label}
          {total > shown.length
            ? ` (showing ${shown.length} of ${total})`
            : ` (${total})`}
        </Text>
        {shown.map((t) => (
          <View
            key={t.id}
            className="flex-row items-center gap-2 px-3 py-1"
          >
            <Text
              className="w-14 shrink-0 text-[10px] font-medium uppercase text-muted-foreground"
              numberOfLines={1}
            >
              {t.status}
            </Text>
            <Text
              className="flex-1 text-xs leading-5 text-foreground"
              numberOfLines={1}
            >
              {t.title}
            </Text>
          </View>
        ))}
      </View>
    ) : null;
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="flex-row flex-wrap gap-x-4 gap-y-1.5 px-3 py-2.5">
        {fields.map((f) => (
          <View key={f.label} className="flex-row items-baseline gap-1.5">
            <Text className="text-[10px] font-medium uppercase text-muted-foreground">
              {f.label}
            </Text>
            <Text className="text-xs leading-5 text-foreground">{f.value}</Text>
          </View>
        ))}
      </View>
      {p.project.description ? (
        <View className="border-t border-border px-3 py-2">
          <Text className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            Description
          </Text>
          <Text className="text-xs leading-5 text-foreground" selectable>
            {p.project.description}
          </Text>
        </View>
      ) : null}
      {previewSection("Open", p.openPreview, p.counts.open)}
      {previewSection("Done", p.donePreview, p.counts.done)}
      {p.attachments.length > 0 ? (
        <View className="border-t border-border px-3 py-2">
          <Text className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            Attachments ({p.attachments.length})
          </Text>
          {p.attachments.map((a, i) => (
            <Text
              key={i}
              className="text-xs leading-5 text-foreground"
              selectable
            >
              {a.label}
              {a.taskId ? ` · task ${a.taskId.slice(0, 8)}` : ""}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Structured tool error (envelope `ok:false`). */
function RunToolErrorCard({ error }: { error: ToolError }) {
  return (
    <View className="mt-1 rounded-md border border-border bg-muted px-3 py-2">
      <Text className="text-xs font-semibold uppercase text-danger-foreground">
        {error.code}
        {error.retryable ? "  ·  retryable" : ""}
      </Text>
      <Text className="mt-0.5 text-xs leading-5 text-foreground" selectable>
        {error.message}
      </Text>
    </View>
  );
}

/** Dispatch a parsed GTD result to its structured card. */
function RunGtdCard({ result }: { result: GtdToolResult }) {
  switch (result.kind) {
    case "task_update":
      return <RunTaskUpdateCard payload={result} />;
    case "task_view":
      return <RunTaskViewCard payload={result} />;
    case "tasks_list":
      return <RunTasksListCard payload={result} />;
    case "projects_list":
      return <RunProjectsListCard payload={result} />;
    case "task_create":
      return <RunTaskCreateCard payload={result} />;
    case "task_assign":
      return <RunTaskAssignCard payload={result} />;
    case "task_comment":
      return <RunTaskCommentCard payload={result} />;
    case "project_view":
      return <RunProjectViewCard payload={result} />;
    default:
      return null;
  }
}

/** list / find — path list. */
function RunFileListCard({
  header,
  items,
}: {
  header: string;
  items: string[];
}) {
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-xs text-muted-foreground">{header}</Text>
      </View>
      {items.length === 0 ? (
        <View className="px-3 py-1.5">
          <Text className="text-xs text-muted-foreground">(empty)</Text>
        </View>
      ) : (
        items.map((entry, i) => (
          <View key={i} className="flex-row items-baseline gap-2 px-3 py-0.5">
            <Text className="text-xs text-muted-foreground">
              {entry.endsWith("/") ? "▸" : "·"}
            </Text>
            <Text
              className="flex-1 text-xs leading-5 text-foreground"
              selectable
            >
              {entry}
            </Text>
          </View>
        ))
      )}
    </View>
  );
}

/** bash — terminal output + changed-file summary. */
function RunBashCard({ data }: { data: Record<string, unknown> }) {
  const stdout = typeof data.stdout === "string" ? stripAnsi(data.stdout) : "";
  const stderr = typeof data.stderr === "string" ? stripAnsi(data.stderr) : "";
  const exitCode = typeof data.exitCode === "number" ? data.exitCode : null;
  const changed = data.changedFiles as
    | { created?: string[]; updated?: string[]; deleted?: string[] }
    | undefined;
  const changeSummary = changed
    ? [
        changed.created?.length ? `${changed.created.length} created` : null,
        changed.updated?.length ? `${changed.updated.length} updated` : null,
        changed.deleted?.length ? `${changed.deleted.length} deleted` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const failed = exitCode !== null && exitCode !== 0;
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="flex-row flex-wrap items-center gap-x-2 border-b border-border px-3 py-1.5">
        <Text
          className={`text-xs ${failed ? "text-danger-foreground" : "text-muted-foreground"}`}
        >
          exit {exitCode ?? "?"}
        </Text>
        {changeSummary ? (
          <Text className="text-xs text-muted-foreground">
            · {changeSummary}
          </Text>
        ) : null}
      </View>
      {stdout ? (
        <Text className="px-3 py-2 text-xs leading-5 text-foreground" selectable>
          {stdout}
        </Text>
      ) : null}
      {stderr ? (
        <Text
          className="border-t border-border px-3 py-2 text-xs leading-5 text-danger-foreground"
          selectable
        >
          {stderr}
        </Text>
      ) : null}
      {!stdout && !stderr ? (
        <View className="px-3 py-2">
          <Text className="text-xs text-muted-foreground">(no output)</Text>
        </View>
      ) : null}
    </View>
  );
}

/** attach_to_task — the pinned attachment. */
function RunAttachCard({ data }: { data: Record<string, unknown> }) {
  const attached = data.attached as
    | { path?: string; title?: string }
    | undefined;
  if (!attached) return null;
  const action = typeof data.action === "string" ? data.action : "attached";
  const title = attached.title || attached.path || "(untitled)";
  return (
    <View className="mt-1 rounded-md border border-border bg-muted px-3 py-2">
      <View className="flex-row items-baseline justify-between gap-2">
        <Text
          className="flex-1 text-xs font-medium leading-5 text-foreground"
          selectable
        >
          {title}
        </Text>
        <Text className="text-[10px] uppercase text-muted-foreground">
          {action}
        </Text>
      </View>
      {attached.path && attached.title ? (
        <Text className="mt-0.5 text-xs text-muted-foreground" selectable>
          {attached.path}
        </Text>
      ) : null}
    </View>
  );
}

/** grep — matches grouped by file. */
function RunGrepCard({ data }: { data: Record<string, unknown> }) {
  const query = typeof data.query === "string" ? data.query : "";
  const total = typeof data.totalMatches === "number" ? data.totalMatches : 0;
  const filesWith =
    typeof data.filesWithMatches === "number" ? data.filesWithMatches : 0;
  const matches = Array.isArray(data.matches) ? data.matches : [];
  const note = typeof data.note === "string" ? data.note : "";
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-xs text-muted-foreground">
          {total} match{total === 1 ? "" : "es"} in {filesWith} file
          {filesWith === 1 ? "" : "s"}
          {query ? ` · “${query}”` : ""}
        </Text>
      </View>
      {matches.length === 0 ? (
        <View className="px-3 py-1.5">
          <Text className="text-xs text-muted-foreground">(no matches)</Text>
        </View>
      ) : (
        matches.map((m, i) => {
          if (typeof m === "string") {
            return (
              <Text
                key={i}
                className="px-3 py-0.5 text-xs leading-5 text-foreground"
                selectable
              >
                {m}
              </Text>
            );
          }
          const mm = m as { file?: string; line?: number; context?: string };
          return (
            <View key={i} className="px-3 py-1">
              <Text className="text-[11px] text-muted-foreground" selectable>
                {mm.file}:{mm.line}
              </Text>
              {mm.context ? (
                <Text
                  className="mt-0.5 text-xs leading-5 text-foreground"
                  selectable
                >
                  {mm.context}
                </Text>
              ) : null}
            </View>
          );
        })
      )}
      {note ? (
        <View className="border-t border-border px-3 py-1.5">
          <Text className="text-xs text-muted-foreground">{note}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** delete — the removed path. */
function RunDeleteCard({ data }: { data: Record<string, unknown> }) {
  const deleted = typeof data.deleted === "string" ? data.deleted : "";
  if (!deleted) return null;
  return (
    <View className="mt-1 rounded-md border border-border bg-muted px-3 py-2">
      <Text className="text-xs leading-5 text-foreground" selectable>
        <Text className="text-muted-foreground">Deleted </Text>
        {deleted}
      </Text>
    </View>
  );
}

/** fetch_url — response meta + body / json / saved path. */
function RunFetchCard({ data }: { data: Record<string, unknown> }) {
  const status = typeof data.status === "number" ? data.status : null;
  const finalUrl = typeof data.finalUrl === "string" ? data.finalUrl : "";
  const contentType =
    typeof data.contentType === "string" ? data.contentType : "";
  const bytes = typeof data.bytes === "number" ? data.bytes : null;
  const response = typeof data.response === "string" ? data.response : "";
  const body = typeof data.body === "string" ? data.body : "";
  const path = typeof data.path === "string" ? data.path : "";
  const meta = [
    status !== null ? `HTTP ${status}` : null,
    contentType || null,
    bytes !== null ? formatByteSize(bytes) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-xs text-muted-foreground">{meta}</Text>
        {finalUrl ? (
          <Text className="mt-0.5 text-[11px] text-muted-foreground" selectable>
            {finalUrl}
          </Text>
        ) : null}
      </View>
      {response === "workspace" ? (
        <View className="px-3 py-2">
          <Text className="text-xs text-foreground" selectable>
            Saved to {path}
          </Text>
        </View>
      ) : response === "json" ? (
        <Text className="px-3 py-2 text-xs leading-5 text-foreground" selectable>
          {JSON.stringify(data.json, null, 2)}
        </Text>
      ) : body ? (
        <Text className="px-3 py-2 text-xs leading-5 text-foreground" selectable>
          {body}
        </Text>
      ) : (
        <View className="px-3 py-2">
          <Text className="text-xs text-muted-foreground">(empty body)</Text>
        </View>
      )}
      {data.truncated ? (
        <View className="border-t border-border px-3 py-1.5">
          <Text className="text-xs text-muted-foreground">truncated</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Bespoke cards for enveloped workspace tools (by tool name); null →
 * caller falls back to the plain result body. */
function renderWorkspaceCard(
  toolName: string | undefined,
  data: Record<string, unknown>,
): ReactNode | null {
  switch (toolName) {
    case "grep":
      return <RunGrepCard data={data} />;
    case "delete":
      return <RunDeleteCard data={data} />;
    case "fetch_url":
      return <RunFetchCard data={data} />;
    case "list": {
      const entries = Array.isArray(data.entries)
        ? (data.entries as string[])
        : [];
      const count = typeof data.count === "number" ? data.count : entries.length;
      const path = typeof data.path === "string" ? data.path : "";
      return (
        <RunFileListCard
          header={`${count} item${count === 1 ? "" : "s"}${path ? ` · ${path}` : ""}`}
          items={entries}
        />
      );
    }
    case "find": {
      const files = Array.isArray(data.files) ? (data.files as string[]) : [];
      const count = typeof data.count === "number" ? data.count : files.length;
      const pattern = typeof data.pattern === "string" ? data.pattern : "";
      return (
        <RunFileListCard
          header={`${count} match${count === 1 ? "" : "es"}${pattern ? ` · ${pattern}` : ""}`}
          items={files}
        />
      );
    }
    case "bash":
      return <RunBashCard data={data} />;
    case "attach_to_task":
      return <RunAttachCard data={data} />;
    default:
      return null;
  }
}

/** write — the written file content (from the call args), numbered. */
function RunFileContentCard({
  path,
  content,
}: {
  path: string;
  content: string;
}) {
  const lines = content.split("\n");
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-xs text-foreground" numberOfLines={1} selectable>
          {path}
        </Text>
        <Text className="mt-0.5 text-xs text-muted-foreground">
          {lines.length} line{lines.length === 1 ? "" : "s"} · new
        </Text>
      </View>
      <View className="px-3 py-1">
        {lines.map((l, i) => (
          <View key={i} className="flex-row">
            <Text className="w-8 shrink-0 text-right text-xs leading-5 text-muted-foreground">
              {i + 1}
            </Text>
            <Text
              className="ml-2 flex-1 text-xs leading-5 text-foreground"
              selectable
            >
              {l || " "}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** edit — before/after of the replaced text (from the call args). */
function RunDiffCard({
  path,
  oldText,
  newText,
}: {
  path: string;
  oldText: string;
  newText: string;
}) {
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-xs text-foreground" numberOfLines={1} selectable>
          {path}
        </Text>
      </View>
      {oldText ? (
        <View className="border-b border-border px-3 py-1.5">
          {oldText.split("\n").map((l, i) => (
            <Text
              key={i}
              className="text-xs leading-5 text-danger-foreground"
              selectable
            >
              − {l}
            </Text>
          ))}
        </View>
      ) : null}
      {newText ? (
        <View className="px-3 py-1.5">
          {newText.split("\n").map((l, i) => (
            <Text
              key={i}
              className="text-xs leading-5 text-success-foreground"
              selectable
            >
              + {l}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** write / edit render from the CALL ARGS (the content / the intended
 * replacement), matching the web renderers — the result envelope only
 * carries counts. */
function renderArgsCard(
  toolName: string | undefined,
  args: unknown,
): ReactNode | null {
  if (!args || typeof args !== "object") return null;
  const a = args as Record<string, unknown>;
  if (
    toolName === "write" &&
    typeof a.path === "string" &&
    typeof a.content === "string"
  ) {
    return <RunFileContentCard path={a.path} content={a.content} />;
  }
  if (
    toolName === "edit" &&
    typeof a.path === "string" &&
    typeof a.old_string === "string" &&
    typeof a.new_string === "string"
  ) {
    return (
      <RunDiffCard path={a.path} oldText={a.old_string} newText={a.new_string} />
    );
  }
  return null;
}

function RunToolRow({ part }: { part: Extract<RunPart, { kind: "tool" }> }) {
  const call: AgentStepLog = {
    step: 0,
    type: "tool_call",
    toolName: part.toolName,
    args: part.args,
    timestamp: part.timestamp,
  };
  const resultText = part.result ?? "";
  const planGate = parsePlanGateFeature(resultText);
  const hasResultOutput =
    Boolean(resultText) && resultText !== "(no output)" && !planGate;
  const isError = part.status === "error";
  const [expanded, setExpanded] = useState(false);
  const line = part.status === "running" ? part.activeForm : part.label;
  // Parse the tool envelope: `data` drives a structured card, `error`
  // renders as a structured error; everything else falls back to the
  // plain result body.
  const env = useMemo(
    () => (isError ? null : parseToolEnvelope(resultText)),
    [isError, resultText],
  );
  const data = env?.data;
  const workspaceCard =
    data && typeof data === "object" && !Array.isArray(data)
      ? renderWorkspaceCard(part.toolName, data as Record<string, unknown>)
      : null;
  const argsCard = renderArgsCard(part.toolName, part.args);
  return (
    <View className="mt-2">
      <Pressable
        onPress={() => hasResultOutput && setExpanded((v) => !v)}
        className="flex-row items-start gap-2 active:opacity-80"
      >
        <View className="h-5 w-4 items-center justify-center">
          <RunStatusIcon status={part.status} />
        </View>
        <Text
          className={`text-sm leading-5 flex-1 ${isError ? "text-danger-foreground" : "text-foreground"}`}
          selectable
        >
          {line}
        </Text>
        {hasResultOutput && (
          <View className="h-5 items-center justify-center">
            <UiIcon
              as={expanded ? ChevronDown : ChevronRight}
              className="text-muted-foreground"
              size={14}
            />
          </View>
        )}
        <View className="h-5 shrink-0 justify-center">
          <Timestamp ts={formatStepTimestamp(part.timestamp)} />
        </View>
      </Pressable>
      {planGate && <PlanUpgradeCard feature={planGate} />}
      {expanded &&
        hasResultOutput &&
        (env?.error ? (
          <RunToolErrorCard error={env.error} />
        ) : argsCard ? (
          argsCard
        ) : isGtdResult(data) ? (
          <RunGtdCard result={data} />
        ) : isTextResult(data) ? (
          <ToolResultBody
            resultText={data.text}
            isError={false}
            toolName={part.toolName}
          />
        ) : typeof data === "string" ? (
          <ToolResultBody
            resultText={data}
            isError={false}
            toolName={part.toolName}
          />
        ) : workspaceCard ? (
          workspaceCard
        ) : (
          <ToolResultBody
            resultText={resultText}
            isError={isError}
            toolName={part.toolName}
          />
        ))}
    </View>
  );
}

function RunMessageRow({
  part,
}: {
  part: Extract<RunPart, { kind: "message" }>;
}) {
  const isUser = part.role === "user";
  return (
    <View className="mt-3 flex-row items-start gap-2">
      <View className="mt-0.5">
        <UiIcon
          as={isUser ? UserRound : MessageCircle}
          className="text-muted-foreground"
          size={14}
        />
      </View>
      <View className="flex-1">
        <View className="flex-row items-center gap-2 mb-0.5">
          {!isUser && part.author ? (
            <Text className="text-muted-foreground text-[10px] font-medium tracking-wide">
              {part.author}
            </Text>
          ) : null}
          <View className="ml-auto">
            <Timestamp ts={formatStepTimestamp(part.timestamp)} />
          </View>
        </View>
        <MessageBody
          text={part.text}
          textClassName={`text-sm leading-5 ${isUser ? "text-muted-foreground" : "text-foreground"}`}
        />
      </View>
    </View>
  );
}

function RunReasoningRow({ text, ts }: { text: string; ts: string }) {
  const [expanded, setExpanded] = useState(false);
  const words = text.trim().split(/\s+/).length;
  return (
    <View className="mt-2">
      <Pressable
        onPress={() => setExpanded((v) => !v)}
        className="flex-row items-center gap-2 active:opacity-80"
      >
        <UiIcon
          as={expanded ? ChevronDown : ChevronRight}
          className="text-muted-foreground"
          size={14}
        />
        <Text className="text-muted-foreground text-xs italic">
          Thought · {words} words
        </Text>
        <View className="ml-auto">
          <Timestamp ts={formatStepTimestamp(ts)} />
        </View>
      </Pressable>
      {expanded ? (
        <Text className="text-muted-foreground text-xs mt-1 ml-6" selectable>
          {text}
        </Text>
      ) : null}
    </View>
  );
}

/** Plan-checklist glyph — unlike tool rows, a done step keeps its check
 * (it's a to-do list; the check is the point). Mirrors web PlanGlyph. */
function PlanStatusIcon({ status }: { status: PlanItem["status"] }) {
  if (status === "done")
    return <UiIcon as={Check} className="text-success-foreground" size={14} />;
  if (status === "in_progress") return <ActivityIndicator size="small" />;
  return (
    <UiIcon as={CircleDashed} className="text-muted-foreground" size={14} />
  );
}

export function LivePlan({ items }: { items: PlanItem[] }) {
  if (items.length === 0) return null;
  const done = items.filter((i) => i.status === "done").length;
  return (
    <View className="mb-3 rounded-md border border-border overflow-hidden">
      <View className="flex-row items-center justify-between px-3 py-1.5 border-b border-border">
        <Text className="text-muted-foreground text-[11px] font-mono">Plan</Text>
        <Text className="text-muted-foreground text-[11px] font-mono">
          {done}/{items.length}
        </Text>
      </View>
      {items.map((item, i) => (
        <View
          key={`${i}-${item.label}`}
          className={`flex-row items-center gap-2 px-3 py-1.5 ${i > 0 ? "border-t border-border" : ""}`}
        >
          <View className="h-5 w-4 items-center justify-center">
            <PlanStatusIcon status={item.status} />
          </View>
          <Text
            className={`flex-1 text-sm ${
              item.status === "done"
                ? "text-muted-foreground line-through"
                : item.status === "pending"
                  ? "text-muted-foreground"
                  : "text-foreground font-medium"
            }`}
          >
            {item.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function RunPartRow({ part }: { part: RunPart }) {
  switch (part.kind) {
    case "message":
      return <RunMessageRow part={part} />;
    case "reasoning":
      return <RunReasoningRow text={part.text} ts={part.timestamp} />;
    case "tool":
      return <RunToolRow part={part} />;
    case "error":
      return (
        <View className="mt-2 flex-row items-start gap-2">
          <UiIcon
            as={XCircle}
            className="mt-0.5 text-danger-foreground"
            size={14}
          />
          <Text className="text-danger-foreground text-sm flex-1" selectable>
            {part.text}
          </Text>
        </View>
      );
  }
}

export function TimelineRow({ entry }: { entry: AgentActivityItem }) {
  const [expanded, setExpanded] = useState(false);
  const canExpand = entry.isExpandable && entry.entries.length > 0;
  // A plan-gate block inside this activity must stay visible even when
  // the details are collapsed — the upgrade prompt is for the user.
  let planGateFeature: string | null = null;
  for (const activityEntry of entry.entries) {
    if (activityEntry.type !== "tool") continue;
    planGateFeature = parsePlanGateFeature(activityEntry.result?.result ?? "");
    if (planGateFeature) break;
  }
  const isSubtleActivity =
    canExpand && entry.tone !== "danger" && entry.tone !== "warning";
  const rowToneClass = isSubtleActivity
    ? "border-border/60"
    : activityToneClass(entry.tone);
  const titleClassName = isSubtleActivity
    ? "text-muted-foreground text-[11px] font-normal opacity-80 flex-1 min-w-0"
    : "text-foreground text-sm font-medium flex-1 min-w-0";
  const descriptionClassName = isSubtleActivity
    ? "text-muted-foreground text-[11px] leading-4 opacity-60 shrink-0"
    : "text-muted-foreground text-sm mt-0.5 leading-5";
  const detailsButtonClassName = isSubtleActivity
    ? "flex-row items-center gap-0.5 active:opacity-70 opacity-70 shrink-0"
    : "flex-row items-center gap-1 active:opacity-70 shrink-0";
  const detailsLabelClassName = isSubtleActivity
    ? "text-muted-foreground text-[11px] font-normal"
    : "text-muted-foreground text-xs font-medium";
  const detailsIconSize = isSubtleActivity ? 12 : 14;

  return (
    <View className={`mt-3 ml-3 pl-3 border-l-2 ${rowToneClass}`}>
      <View className="flex-row items-start gap-2">
        <View className={`mt-0.5 ${isSubtleActivity ? "opacity-70" : ""}`}>
          <ActivityIcon activity={entry} subtle={isSubtleActivity} />
        </View>
        <View className="flex-1 min-w-0">
          <View className="flex-row items-center gap-2">
            <Text
              className={titleClassName}
              selectable
              numberOfLines={isSubtleActivity ? 1 : undefined}
              ellipsizeMode="tail"
            >
              {entry.title}
            </Text>
            {isSubtleActivity && entry.description && (
              <>
                <Text className="text-muted-foreground text-[10px] leading-4 opacity-50">
                  ·
                </Text>
                <Text className={descriptionClassName} selectable>
                  {entry.description}
                </Text>
              </>
            )}
            <Timestamp
              ts={formatStepTimestamp(entry.timestamp)}
              className="shrink-0"
            />
            {canExpand && (
              <Pressable
                onPress={() => setExpanded((v) => !v)}
                hitSlop={6}
                className={detailsButtonClassName}
              >
                <UiIcon
                  as={expanded ? ChevronDown : ChevronRight}
                  className="text-muted-foreground"
                  size={detailsIconSize}
                />
                <Text className={detailsLabelClassName}>
                  {expanded ? "Hide details" : "View details"}
                </Text>
              </Pressable>
            )}
          </View>
          {!isSubtleActivity && entry.description && (
            <MessageBody
              text={entry.description}
              textClassName={descriptionClassName}
              markdownClassName="mt-1"
            />
          )}
        </View>
      </View>
      {/* Collapsed: surface the upgrade card at row level (expanded
          details render their own copy inside the blocked call). */}
      {!expanded && planGateFeature && (
        <PlanUpgradeCard feature={planGateFeature} />
      )}
      {expanded && canExpand && <ActivityDetails activity={entry} />}
    </View>
  );
}

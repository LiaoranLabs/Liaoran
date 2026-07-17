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
  formatGtdToolResultText,
  formatSandboxExecText,
  parseFileReadResult,
  parseGtdToolResult,
  parseSandboxExecResult,
} from "@liaoran/shared/agent/tool-results";
import {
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
import { router } from "expo-router";
import { type ReactNode, memo, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useI18n, type TranslateFn } from "../lib/i18n";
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
            {t("task.create.autoLiaoran.badge")}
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
  // Structured payloads (JSON transcripts) render as the same readable
  // text the model sees, via the shared formatters — no raw JSON on
  // screen, no regex parsing. GTD results, sandbox exec results, and
  // file reads are the structured kinds; everything else is already
  // plain text. File reads gate on the tool name so another tool's
  // payload can't be misparsed by shape.
  const displayText = useMemo(() => {
    if (toolName === "read") {
      const read = parseFileReadResult(resultText);
      if (read) return formatFileReadText(read);
    }
    const gtd = parseGtdToolResult(resultText);
    if (gtd) return formatGtdToolResultText(gtd);
    const exec = parseSandboxExecResult(resultText);
    return exec ? formatSandboxExecText(exec) : resultText;
  }, [resultText, toolName]);
  const lines = useMemo(() => displayText.split("\n"), [displayText]);
  return (
    <View className="mt-1">
      {lines.map((line, i) => (
        <Text
          key={i}
          className={isError ? "text-danger-foreground" : ""}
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

// Mobile renderer for AgentActivityItem[] produced by buildActivityTimeline.
// Raw tool calls remain available inside per-row details.
import {
  type AgentActivityItem,
  type AgentActivitySourceEntry,
} from "@liaoran/shared/agent/activity";
import {
  formatCommand,
  shouldFoldByDefault,
} from "@liaoran/shared/agent/tool-format";
import {
  type AgentStepLog,
  formatStepTimestamp,
} from "@liaoran/shared/agent/timeline";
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
import { type ReactNode, memo, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon as UiIcon } from "./ui/icon";

type ActivityLogEntry = Extract<AgentActivitySourceEntry, { type: "log" }>["entry"];

function Timestamp({ ts }: { ts: string }) {
  return (
    <Text className="text-muted-foreground/60 text-[10px] font-mono">
      {ts}
    </Text>
  );
}

function LogRow({ entry }: { entry: ActivityLogEntry }) {
  const ts = formatStepTimestamp(entry.timestamp);
  if (entry.type === "text") {
    return (
      <View className="mt-2 ml-3 pl-2 border-l-2 border-warning-border">
        <View className="flex-row items-baseline gap-2 mt-1">
          <Timestamp ts={ts} />
          <Text className="text-warning-foreground text-[10px] uppercase tracking-widest">
            assistant
          </Text>
        </View>
        <Text className="text-warning-foreground text-sm mt-0.5" selectable>
          {entry.text ?? ""}
        </Text>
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
}: {
  resultText: string;
  isError: boolean;
}) {
  const lines = useMemo(() => resultText.split("\n"), [resultText]);
  return (
    <View className="mt-1 ml-3 pl-2">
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
        className="flex-row items-start gap-2 pl-3 border-l-2 border-border active:opacity-80"
      >
        <Text className="text-muted-foreground/60 text-[10px] font-mono mt-1">
          {formatStepTimestamp(call.timestamp)}
        </Text>
        <Text className="text-muted-foreground text-xs font-mono mt-0.5">
          {call.toolName ?? "tool"}
        </Text>
        <Text
          className="text-muted-foreground text-xs font-mono mt-0.5 flex-1"
          selectable
        >
          {command}
        </Text>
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
      {expanded && hasResultOutput && (
        <ToolResultBody resultText={resultText} isError={isError} />
      )}
      {expanded && result && !hasResultOutput && (
        <Text className="ml-3 pl-2 text-muted-foreground/60 text-xs mt-1">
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

function ActivityIcon({ activity }: { activity: AgentActivityItem }) {
  const iconClass =
    activity.tone === "danger"
      ? "text-danger-foreground"
      : activity.tone === "success"
        ? "text-success-foreground"
        : activity.tone === "discussion"
          ? "text-discussion-foreground"
          : "text-muted-foreground";
  switch (activity.kind) {
    case "user-message":
      return <UiIcon as={UserRound} className={iconClass} size={14} />;
    case "agent-message":
      return <UiIcon as={MessageCircle} className={iconClass} size={14} />;
    case "context":
      return <UiIcon as={Search} className={iconClass} size={14} />;
    case "file-action":
      return <UiIcon as={FileText} className={iconClass} size={14} />;
    case "task-action":
    case "comment-action":
      return <UiIcon as={PencilLine} className={iconClass} size={14} />;
    case "error":
      return <UiIcon as={XCircle} className={iconClass} size={14} />;
    default:
      return <UiIcon as={CircleDashed} className={iconClass} size={14} />;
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

  return (
    <View className={`mt-3 ml-3 pl-3 border-l-2 ${activityToneClass(entry.tone)}`}>
      <View className="flex-row items-start gap-2">
        <Timestamp ts={formatStepTimestamp(entry.timestamp)} />
        <View className="mt-0.5">
          <ActivityIcon activity={entry} />
        </View>
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-sm font-medium" selectable>
            {entry.title}
          </Text>
          {entry.description && (
            <Text
              className="text-muted-foreground text-sm mt-0.5 leading-5"
              selectable
            >
              {entry.description}
            </Text>
          )}
          {canExpand && (
            <Pressable
              onPress={() => setExpanded((v) => !v)}
              hitSlop={6}
              className="mt-1 flex-row items-center gap-1 active:opacity-70"
            >
              <UiIcon
                as={expanded ? ChevronDown : ChevronRight}
                className="text-muted-foreground"
                size={14}
              />
              <Text className="text-muted-foreground text-xs font-medium">
                {expanded ? "Hide details" : "View details"}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
      {expanded && canExpand && <ActivityDetails activity={entry} />}
    </View>
  );
}

// Mobile renderer for the TimelineEntry[] produced by buildTimeline.
// Web has rich per-tool renderers (DiffView, FileReadView, GtdPanel,
// etc.) on top of the same data; mobile shows the raw result text.
import {
  formatCommand,
  shouldFoldByDefault,
} from "@liaoran/shared/agent/tool-format";
import {
  type AgentStepLog,
  type TimelineEntry,
  formatStepTimestamp,
} from "@liaoran/shared/agent/timeline";
import { ChevronDown, ChevronRight, XCircle } from "lucide-react-native";
import { type ReactNode, memo, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useThemeColors, useTheme } from "../styles/themes/use-theme-colors";

function Timestamp({ ts }: { ts: string }) {
  return (
    <Text className="text-muted-foreground/60 text-[10px] font-mono">
      {ts}
    </Text>
  );
}

function UserBubbleRow({
  text,
  timestamp,
}: {
  text: string;
  timestamp: string;
}) {
  return (
    <View className="mt-2 ml-3 pl-2 border-l-2 border-cyan-500/40">
      <View className="flex-row items-baseline gap-2 mt-1">
        <Timestamp ts={formatStepTimestamp(timestamp)} />
        <Text className="text-cyan-400 text-xs font-medium">you:</Text>
      </View>
      <Text className="text-cyan-300/90 text-sm mt-0.5" selectable>
        {text}
      </Text>
    </View>
  );
}

function AgentBubbleRow({
  text,
  timestamp,
  authorName,
}: {
  text: string;
  timestamp: string;
  authorName: string;
}) {
  return (
    <View className="mt-2 ml-3 pl-2 border-l-2 border-emerald-500/40">
      <View className="flex-row items-baseline gap-2 mt-1">
        <Timestamp ts={formatStepTimestamp(timestamp)} />
        <Text className="text-emerald-400 text-xs font-medium">
          {authorName}:
        </Text>
      </View>
      <Text className="text-emerald-100/90 text-sm mt-0.5" selectable>
        {text}
      </Text>
    </View>
  );
}

function LogRow({ entry }: { entry: AgentStepLog }) {
  const theme = useTheme();
  const ts = formatStepTimestamp(entry.timestamp);
  if (entry.type === "text") {
    return (
      <View className="mt-2 ml-3 pl-2 border-l-2 border-yellow-500/30">
        <View className="flex-row items-baseline gap-2 mt-1">
          <Timestamp ts={ts} />
          <Text className="text-yellow-400/70 text-[10px] uppercase tracking-widest">
            assistant
          </Text>
        </View>
        <Text className="text-yellow-300/90 text-sm mt-0.5" selectable>
          {entry.text ?? ""}
        </Text>
      </View>
    );
  }
  if (entry.type === "error") {
    return (
      <View className="mt-2 ml-3 pl-2 flex-row items-start gap-2">
        <XCircle color={theme.status.danger.fg} size={14} style={{ marginTop: 2 }} />
        <Text className="text-red-400 text-sm flex-1" selectable>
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
    return <Text className="text-fuchsia-400 font-semibold">{line}</Text>;
  }
  if (/^#{1,3}\s+/.test(line)) {
    return <Text className="text-cyan-300 font-semibold">{line}</Text>;
  }
  if (line.startsWith("✔")) {
    return <Text className="text-emerald-400">{line}</Text>;
  }
  if (line.includes("✖")) {
    return <Text className="text-red-400">{line}</Text>;
  }
  const headlineMatch = line.match(
    /^(Updated|Created|Assigned|Posted|No matching|No projectId|Task .* not found|Project .* not found|Refusing|Failed)/,
  );
  if (headlineMatch) {
    const isError =
      line.startsWith("Refusing") || line.startsWith("Failed");
    return (
      <Text className={isError ? "text-red-300" : "text-emerald-300"}>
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
        <Text className="text-yellow-300">{checklistMatch[2]}</Text>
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
          className={isError ? "text-red-400" : ""}
          selectable
        >
          {isError ? line : colorizeResultLine(line)}
        </Text>
      ))}
    </View>
  );
});

function ToolCallRow({
  call,
  result,
  defaultExpanded,
}: {
  call: AgentStepLog;
  result?: AgentStepLog;
  defaultExpanded: boolean;
}) {

  const c = useThemeColors();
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
        className="flex-row items-start gap-2 pl-3 border-l-2 border-transparent active:opacity-80"
      >
        <Text className="text-muted-foreground/60 text-[10px] font-mono mt-1">
          {formatStepTimestamp(call.timestamp)}
        </Text>
        <Text className="text-emerald-500 text-xs font-mono mt-0.5">$</Text>
        <Text className="text-blue-400 text-xs font-mono mt-0.5">
          {call.toolName ?? "tool"}
        </Text>
        <Text
          className="text-emerald-300 text-xs font-mono mt-0.5 flex-1"
          selectable
        >
          {command}
        </Text>
        {hasResultOutput &&
          (expanded ? (
            <ChevronDown color={c.mutedForeground} size={14} style={{ marginTop: 2 }} />
          ) : (
            <ChevronRight color={c.mutedForeground} size={14} style={{ marginTop: 2 }} />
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

export function TimelineRow({ entry }: { entry: TimelineEntry }) {
  if (entry.type === "user-bubble") {
    return <UserBubbleRow text={entry.text} timestamp={entry.timestamp} />;
  }
  if (entry.type === "agent-bubble") {
    return (
      <AgentBubbleRow
        text={entry.text}
        timestamp={entry.timestamp}
        authorName={entry.authorName}
      />
    );
  }
  if (entry.type === "log") {
    return <LogRow entry={entry.entry} />;
  }
  if (entry.type === "tool") {
    return (
      <ToolCallRow
        call={entry.call}
        result={entry.result}
        defaultExpanded
      />
    );
  }
  return null;
}

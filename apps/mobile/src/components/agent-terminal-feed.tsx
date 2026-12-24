import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import {
  formatStepRange,
  formatStepTimestamp,
} from "@liaoran/shared/agent/timeline";
import { formatLocalDateTime } from "@liaoran/shared/util/date";
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Code2,
  Repeat2,
} from "lucide-react-native";
import {
  groupCodeSteps,
  type PlanItem,
  type RunCodeGroup,
  type RunPart,
  type RunTurn,
} from "@liaoran/shared/agent/run-view";
import { codeGroupDisplay } from "@liaoran/shared/agent/tool-display";
import { memo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { AgentToolRow } from "./agent-tool-row";
import { TechnicalDetails } from "./agent-tool-details";
import { MarkdownViewer } from "./markdown-viewer";
import { Icon as UiIcon } from "./ui/icon";
import { LiaoranIcon } from "./logo-mark";

function Timestamp({ ts }: { ts: string }) {
  const label = formatStepTimestamp(ts, { seconds: false });
  if (!label) return null;
  return (
    <Text className="shrink-0 text-terminal-muted text-[10px] font-mono tabular-nums">
      {label}
    </Text>
  );
}

function MessageBody({
  text,
  textClassName,
}: {
  text: string;
  textClassName: string;
}) {
  if (looksLikeMarkdown(text)) {
    return <MarkdownViewer text={text} textClassName={textClassName} />;
  }

  return (
    <Text className={textClassName} selectable>
      {text}
    </Text>
  );
}

const RunMessageRow = memo(function RunMessageRow({
  role,
  author,
  text,
  timestamp,
}: Omit<Extract<RunPart, { kind: "message" }>, "kind" | "key">) {
  const isUser = role === "user";
  return (
    <View
      className={`mt-4 flex-row ${isUser ? "justify-end" : "items-start gap-2.5"}`}
    >
      {!isUser && (
        <View className="mt-1">
          <UiIcon
            as={LiaoranIcon}
            className="text-muted-foreground"
            size={14}
          />
        </View>
      )}
      <View className={isUser ? "max-w-[85%] items-end" : "min-w-0 flex-1"}>
        <View
          className={`mb-1 flex-row items-center gap-2 ${isUser ? "justify-end" : ""}`}
        >
          {!isUser && author ? (
            <Text
              className="min-w-0 shrink text-muted-foreground text-xs font-medium"
              numberOfLines={1}
            >
              {author}
            </Text>
          ) : null}
          <View className={isUser ? "" : "ml-auto"}>
            <Timestamp ts={timestamp} />
          </View>
        </View>
        <View className={isUser ? "rounded-2xl bg-muted px-4 py-2.5" : ""}>
          {isUser ? (
            <Text className="text-sm leading-6 text-foreground" selectable>
              {text}
            </Text>
          ) : (
            <MessageBody
              text={text}
              textClassName="text-sm leading-6 text-foreground"
            />
          )}
        </View>
      </View>
    </View>
  );
});

const RunReasoningRow = memo(function RunReasoningRow({
  text,
  ts,
}: {
  text: string;
  ts: string;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <View className="mt-2">
      <Pressable
        onPress={() => setExpanded((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        className="min-h-11 flex-row items-center gap-2 active:opacity-80"
      >
        <UiIcon
          as={expanded ? ChevronDown : ChevronRight}
          className="text-muted-foreground"
          size={14}
        />
        <Text className="text-muted-foreground text-xs">
          {t("terminal.thinking")}
        </Text>
        {!expanded && (
          <Text
            className="min-w-0 flex-1 text-xs text-muted-foreground"
            numberOfLines={1}
          >
            {text.split("\n", 1)[0].replaceAll("**", "")}
          </Text>
        )}
        <View className="ml-auto">
          <Timestamp ts={ts} />
        </View>
      </Pressable>
      {expanded ? (
        <MarkdownViewer
          text={text}
          className="mt-1 ml-6"
          textClassName="text-muted-foreground text-xs leading-5"
        />
      ) : null}
    </View>
  );
});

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
        <Text className="text-muted-foreground text-[11px] font-mono">
          Plan
        </Text>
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

const RecurringTriggerRow = memo(function RecurringTriggerRow({
  scheduledAt,
  text,
}: Pick<
  Extract<RunPart, { kind: "recurring-trigger" }>,
  "scheduledAt" | "text"
>) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <View className="mt-4 overflow-hidden rounded-lg border border-border bg-muted">
      <View className="flex-row items-center gap-2 px-3 pt-3">
        <UiIcon as={Repeat2} className="text-muted-foreground" size={14} />
        <Text className="text-xs font-medium text-foreground">
          {t("terminal.recurringRun")}
        </Text>
      </View>
      <View className="flex-row flex-wrap gap-x-3 gap-y-1 px-3 pt-2">
        <Text className="text-xs text-muted-foreground">
          {t("terminal.scheduledFor")}
        </Text>
        <Text className="text-xs font-mono text-foreground" selectable>
          {formatLocalDateTime(new Date(scheduledAt))}
        </Text>
      </View>
      <Pressable
        onPress={() => setExpanded((value) => !value)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        className="min-h-11 flex-row items-center gap-2 px-3 active:bg-muted"
      >
        <UiIcon
          as={expanded ? ChevronDown : ChevronRight}
          className="text-muted-foreground"
          size={14}
        />
        <Text className="text-xs text-muted-foreground">
          {t("terminal.triggerPrompt")}
        </Text>
      </Pressable>
      {expanded && (
        <Text
          className="border-t border-border px-3 py-3 text-xs leading-5 text-muted-foreground"
          selectable
        >
          {text}
        </Text>
      )}
    </View>
  );
});

function CodeGroupRow({ group }: { group: RunCodeGroup }) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const { title, stages } = codeGroupDisplay(group, locale);
  const time = expanded && formatStepRange(group.parts);
  return (
    <View className="mt-1 min-w-0">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        className="min-h-11 flex-row items-center gap-2 py-1 active:opacity-80"
      >
        <UiIcon as={Code2} size={16} className="text-muted-foreground" />
        <Text
          className="min-w-0 flex-1 text-[13px] font-medium text-foreground"
          numberOfLines={expanded ? undefined : 2}
        >
          {title}
        </Text>
        <View className="rounded-md bg-muted px-1.5 py-0.5">
          <Text className="text-[11px] text-muted-foreground">
            {t("terminal.tool.codeSteps").replace(
              "{count}",
              String(group.parts.length),
            )}
          </Text>
        </View>
        <UiIcon
          as={expanded ? ChevronDown : ChevronRight}
          size={15}
          className="text-muted-foreground"
        />
      </Pressable>
      {expanded && (
        <View className="ml-2 border-l border-border pl-2">
          {!!time && (
            <Text className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {time}
            </Text>
          )}
          {stages.map((stage) => (
            <View
              key={stage.range}
              className="flex-row items-baseline gap-2 py-1"
            >
              <Text className="min-w-7 text-right text-xs tabular-nums text-muted-foreground">
                {stage.range}
              </Text>
              <Text className="min-w-0 flex-1 text-[13px] leading-5 text-foreground">
                {stage.title}
                {!!stage.subject && (
                  <Text className="text-xs text-muted-foreground">
                    {"  "}
                    {stage.subject}
                  </Text>
                )}
              </Text>
            </View>
          ))}
          <TechnicalDetails>
            {() =>
              group.parts.map(({ key, ...part }, index) => (
                <AgentToolRow key={key} {...part} stepNumber={index + 1} />
              ))
            }
          </TechnicalDetails>
        </View>
      )}
    </View>
  );
}

function RunPartRow({ part }: { part: RunPart | RunCodeGroup }) {
  switch (part.kind) {
    case "code-group":
      return <CodeGroupRow group={part} />;
    case "recurring-trigger":
      return (
        <RecurringTriggerRow scheduledAt={part.scheduledAt} text={part.text} />
      );
    case "message":
      return (
        <RunMessageRow
          role={part.role}
          author={part.author}
          text={part.text}
          timestamp={part.timestamp}
        />
      );
    case "reasoning":
      return <RunReasoningRow text={part.text} ts={part.timestamp} />;
    case "tool":
      return (
        <AgentToolRow
          toolName={part.toolName}
          args={part.args}
          result={part.result}
          status={part.status}
          timestamp={part.timestamp}
        />
      );
  }
}

export function RunFeed({
  turns,
  working,
}: {
  turns: RunTurn[];
  working: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      {turns.map((turn) =>
        turn.parts.length > 0 ? (
          <View key={turn.key} className="mb-5">
            {groupCodeSteps(turn.parts).map((part) => (
              <RunPartRow key={part.key} part={part} />
            ))}
          </View>
        ) : null,
      )}
      {working && (
        <View className="px-4 py-2 flex-row items-center gap-2">
          <ActivityIndicator size="small" />
          <Text className="text-muted-foreground text-xs">
            {t("terminal.working")}
          </Text>
        </View>
      )}
    </>
  );
}

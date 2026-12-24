import { router } from "expo-router";
import { memo, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  Brain,
  Check,
  ChevronRight,
  Code2,
  ExternalLink,
  FilePenLine,
  FileText,
  FolderOpen,
  Globe,
  ListChecks,
  Paperclip,
  Search,
  Sparkles,
  Terminal,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react-native";
import {
  buildToolDisplay,
  toolDetailState,
  toolTargetLabel,
  type ToolKind,
  type ToolDisplay,
} from "@liaoran/shared/agent/tool-display";
import type { RunPart } from "@liaoran/shared/agent/run-view";
import { formatStepTimestamp } from "@liaoran/shared/agent/timeline";
import { planGateMessageKey } from "@liaoran/shared/agent/tool-results";
import { useI18n } from "../lib/i18n";
import { requestBillingPlans } from "../stores/billing-ui";
import { ToolDetails, ToolLink, ToolText } from "./agent-tool-details";
import { Icon } from "./ui/icon";

const ICONS: Record<ToolKind, LucideIcon> = {
  task: ListChecks,
  read: FileText,
  write: FilePenLine,
  edit: FilePenLine,
  files: FolderOpen,
  search: Search,
  web: Globe,
  command: Terminal,
  code: Code2,
  delegate: Users,
  memory: Brain,
  skill: Sparkles,
  preview: Globe,
  attachment: Paperclip,
  generic: Wrench,
};

function ToolState({ status }: { status: ToolDisplay["status"] }) {
  const { t } = useI18n();
  if (status === "running") return <ActivityIndicator size="small" />;
  if (status === "error")
    return (
      <View
        accessibilityLabel={t("agentTask.status.failed")}
        className="size-1.5 rounded-full bg-danger-foreground"
      />
    );
  return <Icon as={Check} size={12} className="text-muted-foreground" />;
}

function ToolBadge({ badge }: { badge: ToolDisplay["badge"] }) {
  const { t } = useI18n();
  if (!badge) return null;
  return (
    <View className="rounded-md bg-muted px-1.5 py-0.5">
      <Text
        className={`text-[10px] ${badge.danger ? "text-danger-foreground" : "text-muted-foreground"}`}
      >
        {t(badge.label).replace("{count}", String(badge.value))}
      </Text>
    </View>
  );
}

function PlanGate({ feature }: { feature: string }) {
  const { t } = useI18n();
  return (
    <View className="mt-2 gap-2 rounded-lg border border-border bg-muted px-3 py-2">
      <Text className="text-sm leading-6 text-foreground">
        {t(planGateMessageKey(feature))}
      </Text>
      {feature !== "webAccess" && (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            requestBillingPlans();
            router.push("/settings/billing");
          }}
          className="min-h-11 items-center justify-center self-start rounded-md bg-primary px-3"
        >
          <Text className="text-sm font-medium text-primary-foreground">
            {t("agent.featureBlocked.action")}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

export const AgentToolRow = memo(function AgentToolRow({
  toolName,
  args,
  result,
  status,
  timestamp,
  stepNumber,
}: Pick<
  Extract<RunPart, { kind: "tool" }>,
  "toolName" | "args" | "result" | "status" | "timestamp"
> & { stepNumber?: number }) {
  const { t, locale } = useI18n();
  const display = useMemo(
    () => buildToolDisplay({ toolName, args, result, status }, locale),
    [toolName, args, result, status, locale],
  );
  const [open, setOpen] = useState<boolean | null>(null);
  const { expanded, hasDetail, summary, target, inlineError, detailError } =
    toolDetailState(toolName, display, open);
  const time = expanded && formatStepTimestamp(timestamp);
  return (
    <View className="mt-1 min-w-0">
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{
            expanded: hasDetail ? expanded : undefined,
            disabled: !hasDetail,
          }}
          disabled={!hasDetail}
          onPress={() => setOpen(!expanded)}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 py-1 active:opacity-80"
        >
          {stepNumber ? (
            <Text className="min-w-4 text-center text-xs tabular-nums text-muted-foreground">
              {stepNumber}
            </Text>
          ) : (
            <Icon
              as={ICONS[display.kind]}
              size={16}
              className="text-muted-foreground"
            />
          )}
          <View className="min-w-0 flex-1">
            <View className="flex-row items-center gap-2">
              <Text
                className="min-w-0 flex-1 text-[13px] font-medium text-foreground"
                numberOfLines={expanded ? undefined : 2}
              >
                {display.title}
              </Text>
              <ToolBadge badge={display.badge} />
            </View>
            {Boolean(summary) && (
              <Text
                numberOfLines={toolName === "browser" ? 2 : 1}
                className="mt-0.5 text-xs text-muted-foreground"
              >
                {summary}
              </Text>
            )}
          </View>
          <ToolState status={display.status} />
          {hasDetail && (
            <Icon
              as={ChevronRight}
              size={15}
              className="text-muted-foreground"
              style={{ transform: [{ rotate: expanded ? "90deg" : "0deg" }] }}
            />
          )}
        </Pressable>
        {target && (
          <ToolLink
            target={target}
            label={t(toolTargetLabel(target))}
            className="min-h-11 min-w-11 items-center justify-center"
          >
            <Icon
              as={ExternalLink}
              size={15}
              className="text-muted-foreground"
            />
          </ToolLink>
        )}
      </View>
      {inlineError && (
        <Text numberOfLines={2} className="ml-6 text-xs text-danger-foreground">
          {inlineError}
        </Text>
      )}
      {display.planGate && (
        <View className="ml-6">
          <PlanGate feature={display.planGate} />
        </View>
      )}
      {expanded && (
        <View className="ml-6 mt-1 min-w-0 gap-2 border-l border-border pl-3">
          {!!time && (
            <Text className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {time}
            </Text>
          )}
          {detailError && <ToolText text={detailError} danger />}
          <ToolDetails details={display.details} />
        </View>
      )}
    </View>
  );
});

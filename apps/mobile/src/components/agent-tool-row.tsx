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
  toolTargetLabel,
  type ToolKind,
  type ToolDisplay,
} from "@liaoran/shared/agent/tool-display";
import type { RunPart } from "@liaoran/shared/agent/run-view";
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
}: Pick<
  Extract<RunPart, { kind: "tool" }>,
  "toolName" | "args" | "result" | "status"
>) {
  const { t } = useI18n();
  const display = useMemo(
    () => buildToolDisplay({ toolName, args, result, status }),
    [toolName, args, result, status],
  );
  const [open, setOpen] = useState<boolean | null>(null);
  const failed = display.status === "error";
  const expanded = open ?? failed;
  const hasDetail = display.details.length > 0 || Boolean(display.error);
  return (
    <View className="mt-2 min-w-0">
      <View className="flex-row items-center gap-2">
        <Icon
          as={ICONS[display.kind]}
          size={16}
          className="text-muted-foreground"
        />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{
            expanded: hasDetail ? expanded : undefined,
            disabled: !hasDetail,
          }}
          disabled={!hasDetail}
          onPress={() => setOpen(!expanded)}
          className="min-h-11 min-w-0 flex-1 justify-center py-1 active:opacity-80"
        >
          <View className="flex-row items-center gap-2">
            <Text
              className="min-w-0 flex-1 text-[13px] font-medium text-foreground"
              numberOfLines={1}
            >
              {t(display.titleKey)}
            </Text>
            <ToolBadge badge={display.badge} />
          </View>
          {Boolean(display.summary) && (
            <Text
              numberOfLines={1}
              className="mt-0.5 text-xs text-muted-foreground"
            >
              {display.summary}
            </Text>
          )}
        </Pressable>
        <ToolState status={display.status} />
        {display.target && (
          <ToolLink
            target={display.target}
            label={t(toolTargetLabel(display.target))}
            className="min-h-11 min-w-11 items-center justify-center"
          >
            <Icon
              as={ExternalLink}
              size={15}
              className="text-muted-foreground"
            />
          </ToolLink>
        )}
        {hasDetail && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(display.titleKey)}
            accessibilityState={{ expanded }}
            onPress={() => setOpen(!expanded)}
            className="min-h-11 min-w-11 items-center justify-center"
          >
            <Icon
              as={ChevronRight}
              size={15}
              className="text-muted-foreground"
              style={{ transform: [{ rotate: expanded ? "90deg" : "0deg" }] }}
            />
          </Pressable>
        )}
      </View>
      {!expanded && display.error && (
        <Text numberOfLines={1} className="ml-6 text-xs text-danger-foreground">
          {display.error.split("\n", 1)[0]}
        </Text>
      )}
      {display.planGate && (
        <View className="ml-6">
          <PlanGate feature={display.planGate} />
        </View>
      )}
      {expanded && hasDetail && (
        <View className="ml-6 mt-1 min-w-0 gap-2 border-l border-border pl-3">
          {display.error && <ToolText text={display.error} danger />}
          <ToolDetails details={display.details} />
        </View>
      )}
    </View>
  );
});

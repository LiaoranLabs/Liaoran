import {
  isSandboxUp,
  SANDBOX_JOB_STATUS_LABEL_KEYS,
  SANDBOX_START_STAGE_LABEL_KEYS,
  SANDBOX_STATUS_LABEL_KEYS,
  type SandboxJobOutput,
} from "@liaoran/shared/agent/sandbox-tools";
import { ArrowLeft } from "lucide-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon as UiIcon } from "../../components/ui/icon";
import {
  useSandboxActions,
  useSandboxJobOutput,
  useSandboxJobs,
  useSandboxStatus,
} from "@liaoran/shared/hooks/use-sandbox";
import { useSpaceApi } from "../../lib/space-api";
import { useSpaceSnapshot } from "../../stores/space-store";
import { queryClient } from "../../query-client";
import { confirmDestructive } from "../../lib/alerts";
import { useI18n } from "../../lib/i18n";
import { useSettingsNavigation } from "../../lib/settings-navigation";

function ActionButton({
  label,
  destructive = false,
  disabled,
  expanded,
  onPress,
}: {
  label: string;
  destructive?: boolean;
  disabled: boolean;
  expanded?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled, expanded }}
      className={`rounded-lg border border-border px-4 py-2 active:bg-muted ${
        disabled ? "opacity-50" : ""
      }`}
    >
      <Text
        className={`text-sm font-medium ${
          destructive ? "text-destructive" : "text-foreground"
        }`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function JobOutput({ data }: { data: SandboxJobOutput }) {
  const { t } = useI18n();
  return (
    <ScrollView nestedScrollEnabled className="max-h-56 rounded-lg border border-border bg-muted" contentContainerClassName="gap-2 p-2">
      {data.stdout && (
        <View className="gap-1">
          <Text className="text-xs font-medium text-muted-foreground">stdout</Text>
          <Text selectable className="font-mono text-xs text-foreground">{data.stdout}</Text>
        </View>
      )}
      {data.stderr && (
        <View className="gap-1">
          <Text className="text-xs font-medium text-muted-foreground">stderr</Text>
          <Text selectable className="font-mono text-xs text-foreground">{data.stderr}</Text>
        </View>
      )}
      {!data.stdout && !data.stderr && (
        <Text className="text-xs text-muted-foreground">{t("terminal.tool.noOutput")}</Text>
      )}
      {data.truncated && (
        <Text className="text-xs text-muted-foreground">{t("terminal.tool.truncated")}</Text>
      )}
    </ScrollView>
  );
}

export default function SandboxSettingsScreen() {
  const api = useSpaceApi();
  const { space, userId, switching } = useSpaceSnapshot();
  const readOnly = space?.role === "viewer";
  const { back: safeBack } = useSettingsNavigation();
  const { t } = useI18n();
  const status = useSandboxStatus({ api, queryClient });
  const { stop, purge } = useSandboxActions({ api, queryClient });
  const tenantId = space?.id ?? userId;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { jobs, stopJob } = useSandboxJobs({
    api,
    queryClient,
    tenantId,
    enabled: !readOnly && !switching,
    keepJobId: expandedId,
  });
  const openJobId = !readOnly && !switching && jobs.data?.some((job) => job.jobId === expandedId)
    ? expandedId
    : null;
  const output = useSandboxJobOutput({ api, queryClient, tenantId, jobId: openJobId });
  const s = status.data;
  const sandboxStatus = s?.status ?? "none";
  const stopping = sandboxStatus === "stopping" || stop.isPending;
  const startPercent = s?.progress?.fraction === undefined
    ? undefined
    : Math.round(s.progress.fraction * 100);
  const details = s?.lastUsedAt
    ? [
        `${t("sandbox.settings.lastUsed")} ${new Date(s.lastUsedAt).toLocaleString()}`,
        s.hasSnapshot && t("sandbox.settings.snapshotSaved"),
      ]
        .filter(Boolean)
        .join(" · ")
    : t("sandbox.settings.empty");

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => safeBack("/(tabs)/settings")} hitSlop={8}>
          <UiIcon as={ArrowLeft} className="text-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("sandbox.settings.title")}
        </Text>
        <View className="w-6" />
      </View>

      <ScrollView className="flex-1" contentContainerClassName="p-4 gap-4">
        <Text className="text-muted-foreground text-sm">
          {t("sandbox.settings.description")}
        </Text>
        {status.isLoading ? (
          <ActivityIndicator />
        ) : (
          <View className="gap-3 rounded-xl border border-border bg-card p-4">
            <View className="flex-row items-center gap-2">
              <View
                className={`size-2 rounded-full ${
                  isSandboxUp(sandboxStatus)
                    ? "bg-success"
                    : "bg-muted-foreground"
                }`}
              />
              <Text className="text-foreground text-base font-medium">
                {t(SANDBOX_STATUS_LABEL_KEYS[sandboxStatus])}
              </Text>
            </View>
            <Text className="text-muted-foreground text-xs">{details}</Text>
            {sandboxStatus === "starting" && (
              <View
                className="gap-1"
                accessibilityRole="progressbar"
                accessibilityValue={
                  startPercent === undefined ? undefined : { min: 0, max: 100, now: startPercent }
                }
              >
                <View className="flex-row justify-between">
                  <Text className="text-muted-foreground text-xs">
                    {t(SANDBOX_START_STAGE_LABEL_KEYS[s?.progress?.stage ?? "container"])}
                  </Text>
                  {startPercent !== undefined && (
                    <Text className="text-muted-foreground text-xs">{startPercent}%</Text>
                  )}
                </View>
                <View className="h-1 overflow-hidden rounded-full bg-muted">
                  <View
                    className={`h-full rounded-full ${startPercent === undefined ? "bg-primary/40" : "bg-primary"}`}
                    style={{ width: `${startPercent ?? 100}%` }}
                  />
                </View>
              </View>
            )}
            {sandboxStatus !== "none" && (
              <View className="flex-row gap-2">
                {(isSandboxUp(sandboxStatus) || stopping) && (
                  <ActionButton
                    label={t(
                      stopping
                        ? SANDBOX_STATUS_LABEL_KEYS.stopping
                        : "sandbox.panel.stop",
                    )}
                    disabled={
                      readOnly || stopping || sandboxStatus === "starting"
                    }
                    onPress={() => stop.mutate()}
                  />
                )}
                <ActionButton
                  label={t("sandbox.settings.purge")}
                  destructive
                  disabled={
                    readOnly || purge.isPending || sandboxStatus !== "stopped"
                  }
                  onPress={() =>
                    confirmDestructive({
                      title: t("sandbox.settings.purge"),
                      message: t("sandbox.settings.purgeConfirm"),
                      confirmLabel: t("common.delete"),
                      cancelLabel: t("common.cancel"),
                      onConfirm: () => purge.mutate(),
                    })
                  }
                />
              </View>
            )}
            {sandboxStatus !== "none" && sandboxStatus !== "stopped" && (
              <Text className="text-muted-foreground text-xs">
                {t("sandbox.settings.stopBeforeDelete")}
              </Text>
            )}
          </View>
        )}
        {!readOnly && (
          <View className="gap-3 rounded-xl border border-border bg-card p-4">
            <Text className="text-base font-medium text-foreground">{t("sandbox.jobs.title")}</Text>
            {jobs.isLoading && <ActivityIndicator />}
            {jobs.isError && (
              <Text accessibilityRole="alert" className="text-sm text-destructive">
                {t("sandbox.jobs.loadError")}
              </Text>
            )}
            {stopJob.isError && (
              <Text accessibilityRole="alert" className="text-sm text-destructive">
                {t("sandbox.jobs.stopError")}
              </Text>
            )}
            {jobs.data?.length === 0 && (
              <Text className="text-sm text-muted-foreground">{t("sandbox.jobs.empty")}</Text>
            )}
            {jobs.data?.map((job) => {
              const requestingStop = stopJob.isPending && stopJob.variables === job.jobId;
              const status = requestingStop ? "stopping" : job.status;
              const expanded = job.jobId === openJobId;
              return (
                <View key={job.jobId} className="gap-2 border-t border-border pt-3">
                  <Text className="font-mono text-xs text-foreground" numberOfLines={2}>{job.command}</Text>
                  <Text className="text-xs text-muted-foreground">
                    {new Date(job.startedAt).toLocaleString()}
                  </Text>
                  <View className="flex-row flex-wrap items-center justify-between gap-2">
                    <Text className="text-sm text-foreground" accessibilityLiveRegion="polite">
                      {t(SANDBOX_JOB_STATUS_LABEL_KEYS[status])}
                    </Text>
                    <View className="flex-row flex-wrap gap-2">
                      <ActionButton
                        label={t("sandbox.jobs.output")}
                        disabled={switching}
                        expanded={expanded}
                        onPress={() => setExpandedId(expanded ? null : job.jobId)}
                      />
                      {job.status === "running" && (
                        <ActionButton
                          label={t("sandbox.panel.stop")}
                          destructive
                          disabled={stopJob.isPending || switching}
                          onPress={() => stopJob.mutate(job.jobId)}
                        />
                      )}
                    </View>
                  </View>
                  {expanded && (
                    <>
                      {output.isLoading && <ActivityIndicator />}
                      {output.isError && (
                        <Text accessibilityRole="alert" className="text-xs text-destructive">
                          {t("sandbox.jobs.outputError")}
                        </Text>
                      )}
                      {output.data && <JobOutput data={output.data} />}
                    </>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

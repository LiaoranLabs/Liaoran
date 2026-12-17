import {
  isSandboxUp,
  SANDBOX_JOB_STATUS_LABEL_KEYS,
  SANDBOX_START_STAGE_LABEL_KEYS,
  sandboxStartPercent,
  SANDBOX_STATUS_LABEL_KEYS,
  type SandboxJobOutput,
  type SandboxStatus,
} from "@liaoran/shared/agent/sandbox-tools";
import { ArrowLeft, Check, ChevronDown, ChevronUp, Lock } from "lucide-react-native";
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
  sandboxPerformanceSettings,
  sandboxStatusLabel,
  type SandboxPerformanceMutation,
  useSandboxActions,
  useSandboxJobOutput,
  useSandboxJobs,
  useSandboxStatus,
} from "@liaoran/shared/hooks/use-sandbox";
import { useBillingUsage } from "../../lib/use-billing";
import { useSpaceApi } from "../../lib/space-api";
import { useSpaceSnapshot } from "../../stores/space-store";
import { queryClient } from "../../query-client";
import { confirmDestructive } from "../../lib/alerts";
import { useI18n } from "../../lib/i18n";
import { cn } from "../../lib/utils";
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

function SandboxPerformance({
  status,
  canWrite,
  busy,
  mutation,
}: {
  status: SandboxStatus;
  canWrite: boolean;
  busy: boolean;
  mutation: SandboxPerformanceMutation;
}) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const { locked, disabled, failed, hint, summary, options } = sandboxPerformanceSettings(
    locale,
    status,
    canWrite,
    busy,
    mutation,
  );
  return (
    <View className="gap-3 rounded-xl border border-border bg-card p-4">
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="min-h-11 flex-row items-center gap-3 active:opacity-80"
      >
        <View className="flex-1 gap-0.5">
          <Text className="text-base font-medium text-foreground">{t("sandbox.performance.title")}</Text>
          <Text className="text-xs text-muted-foreground">{summary}</Text>
        </View>
        <UiIcon as={open ? ChevronUp : ChevronDown} size={18} className="text-muted-foreground" />
      </Pressable>
      {open && (
        <>
          <View className={locked ? "flex-row items-center gap-2 rounded-lg bg-muted p-3" : ""}>
            {locked && <UiIcon as={Lock} size={16} className="text-muted-foreground" />}
            <Text
              accessibilityLiveRegion="polite"
              className={locked ? "flex-1 text-sm text-foreground" : "text-xs text-muted-foreground"}
            >
              {hint}
            </Text>
          </View>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={t("sandbox.performance.title")}
            className="overflow-hidden rounded-lg border border-border"
          >
            {options.map(({ value, name, use, resources, checked, isDefault }, index) => (
              <Pressable
                key={value}
                accessibilityRole="radio"
                accessibilityState={{ checked, disabled }}
                disabled={disabled}
                onPress={() => {
                  if (!checked) mutation.mutate(value);
                }}
                className={cn(
                  "min-h-11 flex-row items-center gap-3 px-3 py-2.5 active:bg-muted",
                  index > 0 && "border-t border-border",
                  checked && "bg-primary/10",
                  locked && !checked && "opacity-60",
                )}
              >
                <View className="flex-1 gap-0.5">
                  <View className="flex-row flex-wrap items-center gap-2">
                    <Text className="text-sm font-medium text-foreground">{name}</Text>
                    {isDefault && (
                      <View className="rounded-full bg-muted px-2 py-0.5">
                        <Text className="text-xs font-medium text-muted-foreground">
                          {t("sandbox.performance.default")}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text className="text-xs text-muted-foreground">{use}</Text>
                  <Text className="text-xs text-muted-foreground">{resources.join(" · ")}</Text>
                </View>
                {checked && <UiIcon as={Check} size={18} className="text-primary" />}
              </Pressable>
            ))}
          </View>
        </>
      )}
      {failed && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t("sandbox.performance.saveError")}
        </Text>
      )}
    </View>
  );
}

function SandboxStatusCard({
  status,
  actions,
  disabled,
}: {
  status: SandboxStatus;
  actions: ReturnType<typeof useSandboxActions>;
  disabled: boolean;
}) {
  const { locale, t } = useI18n();
  const { stop, purge } = actions;
  const sandboxStatus = status.status;
  const stopping = sandboxStatus === "stopping" || stop.isPending;
  const startPercent = sandboxStartPercent(status.progress);
  const details = status.lastUsedAt
    ? [
        `${t("sandbox.settings.lastUsed")} ${new Date(status.lastUsedAt).toLocaleString()}`,
        status.hasSnapshot && t("sandbox.settings.snapshotSaved"),
      ]
        .filter(Boolean)
        .join(" · ")
    : t("sandbox.settings.empty");

  return (
    <View className="gap-3 rounded-xl border border-border bg-card p-4">
      <View className="flex-row items-center gap-2">
        <View
          className={`size-2 rounded-full ${
            isSandboxUp(sandboxStatus)
              ? "bg-success"
              : "bg-muted-foreground"
          }`}
        />
        <Text accessibilityLiveRegion="polite" className="flex-1 text-foreground text-base font-medium">
          {sandboxStatusLabel(locale, status)}
        </Text>
      </View>
      <Text className="text-muted-foreground text-xs">{details}</Text>
      {sandboxStatus === "starting" && (
        <View
          className="gap-1"
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: 100, now: startPercent }}
        >
          <View className="flex-row justify-between">
            <Text className="text-muted-foreground text-xs">
              {t(SANDBOX_START_STAGE_LABEL_KEYS[status.progress?.stage ?? "container"])}
            </Text>
            <Text className="text-muted-foreground text-xs">{startPercent}%</Text>
          </View>
          <View className="h-1 overflow-hidden rounded-full bg-muted">
            <View
              className="h-full rounded-full bg-primary"
              style={{ width: `${startPercent}%` }}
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
              disabled={disabled || sandboxStatus !== "running"}
              onPress={() => stop.mutate()}
            />
          )}
          <ActionButton
            label={t("sandbox.settings.purge")}
            destructive
            disabled={disabled || sandboxStatus !== "stopped"}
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
  );
}

function SandboxJobs({
  api,
  tenantId,
  switching,
}: {
  api: ReturnType<typeof useSpaceApi>;
  tenantId: string | null;
  switching: boolean;
}) {
  const { t } = useI18n();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { jobs, stopJob } = useSandboxJobs({
    api,
    queryClient,
    tenantId,
    enabled: !switching,
    keepJobId: expandedId,
  });
  const openJobId = !switching && jobs.data?.some((job) => job.jobId === expandedId)
    ? expandedId
    : null;
  const output = useSandboxJobOutput({ api, queryClient, tenantId, jobId: openJobId });

  return (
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
  );
}

export default function SandboxSettingsScreen() {
  const api = useSpaceApi();
  const { space, userId, switching } = useSpaceSnapshot();
  const readOnly = space?.role === "viewer";
  const { back: safeBack } = useSettingsNavigation();
  const { t } = useI18n();
  const status = useSandboxStatus({ api, queryClient });
  const actions = useSandboxActions({ api, queryClient });
  const sandboxEnabled = useBillingUsage().data?.features.sandbox;
  const s = status.isError ? undefined : status.data;
  const actionsDisabled = readOnly || switching || actions.isBusy || status.isPaused;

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
        ) : !s ? (
          <View className="flex-row items-center gap-3">
            <Text accessibilityRole="alert" className="flex-1 text-sm text-destructive">
              {t("sandbox.settings.loadError")}
            </Text>
            <ActionButton
              label={t("spaces.retry")}
              disabled={switching || status.isFetching}
              onPress={() => status.refetch()}
            />
          </View>
        ) : (
          <SandboxStatusCard status={s} actions={actions} disabled={actionsDisabled} />
        )}
        {sandboxEnabled && s && (
          <SandboxPerformance
            status={s}
            canWrite={!readOnly}
            busy={actionsDisabled || status.isFetching}
            mutation={actions.setPerformance}
          />
        )}
        {!readOnly && (
          <SandboxJobs api={api} tenantId={space?.id ?? userId} switching={switching} />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

import {
  BillingUsageResponseSchema,
  createBillingFormatters,
  formatBillingPeriod,
  isUnlimitedBillingQuota,
  type BillingFormatters,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarRange,
  Database,
  HardDrive,
  Sparkles,
} from "lucide-react-native";
import { useMemo, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../../src/api/client";
import { Icon as UiIcon } from "../../../src/components/ui/icon";
import { useI18n } from "../../../src/lib/i18n";
import { formatCopy } from "../../../src/lib/i18n-format";
import { safeBack } from "../../../src/lib/navigation";

export default function BillingUsageScreen() {
  const { t, locale } = useI18n();
  const usage = useBillingUsage();

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between border-b border-border px-4 py-3">
        <Pressable onPress={() => safeBack("/settings/billing")} hitSlop={8}>
          <UiIcon as={ArrowLeft} className="text-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("billing.usagePageTitle")}
        </Text>
        <View className="w-6" />
      </View>

      {usage.isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator />
        </View>
      ) : usage.isError ? (
        <View className="flex-1 px-4 pt-5">
          <StateCard
            icon={AlertTriangle}
            title={t("billing.loadFailed")}
            description={
              usage.error instanceof Error
                ? usage.error.message
                : t("billing.loadFailedDescription")
            }
          >
            <ActionButton
              label={t("billing.retry")}
              onPress={() => void usage.refetch()}
            />
          </StateCard>
        </View>
      ) : usage.data ? (
        <BillingUsageContent usage={usage.data} locale={locale} />
      ) : null}
    </SafeAreaView>
  );
}

function BillingUsageContent({
  usage,
  locale,
}: {
  usage: BillingUsageResponse;
  locale: string;
}) {
  const { t } = useI18n();
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
  const aiPercent = usagePercent(
    usage.usage.aiCreditsUsed,
    usage.quotas.aiCredits,
  );
  const workspacePercent = usagePercent(
    usage.usage.workspaceBytes,
    usage.quotas.workspaceBytes,
  );

  return (
    <ScrollView className="flex-1">
      <View className="gap-4 px-4 pb-10 pt-5">
        <Text className="text-muted-foreground text-sm leading-6">
          {t("billing.usagePageDescription")}
        </Text>

        {(usage.overLimit.aiCredits || usage.overLimit.workspaceBytes) && (
          <OverLimitNotice />
        )}

        <CreditsCard usage={usage} formatters={formatters} />

        <UsageCard
          icon={Sparkles}
          title={t("billing.aiUsageAndCredits")}
          description={t("billing.aiUsageSummary")
            .replace(
              "{used}",
              formatters.integer(usage.usage.aiCreditsUsed),
            )
            .replace("{limit}", formatters.integer(usage.quotas.aiCredits))}
          used={formatters.integer(usage.usage.aiCreditsUsed)}
          limit={formatters.integer(usage.quotas.aiCredits)}
          percent={aiPercent}
          overLimit={usage.overLimit.aiCredits}
        />

        <UsageCard
          icon={HardDrive}
          title={t("billing.workspaceUsage")}
          description={t("billing.workspaceUsageSummary")
            .replace(
              "{used}",
              formatBytes(usage.usage.workspaceBytes, formatters),
            )
            .replace(
              "{limit}",
              formatQuotaBytes(
                usage.quotas.workspaceBytes,
                formatters,
                t("billing.unlimited"),
              ),
            )}
          used={formatBytes(usage.usage.workspaceBytes, formatters)}
          limit={formatQuotaBytes(
            usage.quotas.workspaceBytes,
            formatters,
            t("billing.unlimited"),
          )}
          percent={workspacePercent}
          overLimit={usage.overLimit.workspaceBytes}
        />

        <PeriodCard usage={usage} formatters={formatters} />

        <AiUsageDetailCard usage={usage} formatters={formatters} />

        <HistoryCard />
      </View>
    </ScrollView>
  );
}

function CreditsCard({
  usage,
  formatters,
}: {
  usage: BillingUsageResponse;
  formatters: BillingFormatters;
}) {
  const { t } = useI18n();
  const remaining = Math.max(
    usage.quotas.aiCredits - usage.usage.aiCreditsUsed,
    0,
  );
  return (
    <View className="rounded-xl border border-border bg-card p-4">
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1">
          <Text className="text-foreground text-base font-semibold">
            {t("billing.creditsSection")}
          </Text>
          <Text className="text-muted-foreground text-sm mt-1">
            {t("billing.workspaceCreditsAvailable").replace(
              "{amount}",
              formatters.integer(remaining),
            )}
          </Text>
        </View>
        <View className="rounded-xl border border-border px-3 py-2 opacity-45">
          <Text className="text-foreground text-sm font-semibold">
            {t("billing.addCredits")}
          </Text>
        </View>
      </View>
      <View className="mt-4 border-t border-border pt-4">
        <Text className="text-foreground text-sm font-semibold">
          {t("billing.automaticReload")}
        </Text>
        <Text className="text-muted-foreground text-sm mt-1">
          {t("billing.automaticReloadDescription")}
        </Text>
      </View>
    </View>
  );
}

function OverLimitNotice() {
  const { t } = useI18n();
  return (
    <View className="rounded-xl border border-destructive/30 bg-destructive/10 p-4">
      <View className="flex-row items-start gap-3">
        <UiIcon as={AlertTriangle} className="text-destructive" size={18} />
        <View className="flex-1">
          <Text className="text-destructive text-sm font-semibold">
            {t("billing.overLimit.title")}
          </Text>
          <Text className="text-destructive text-sm mt-1 opacity-80">
            {t("billing.overLimit.body")}
          </Text>
        </View>
      </View>
    </View>
  );
}

function UsageCard({
  icon,
  title,
  description,
  used,
  limit,
  percent,
  overLimit,
}: {
  icon: typeof Sparkles;
  title: string;
  description: string;
  used: string;
  limit: string;
  percent: number;
  overLimit: boolean;
}) {
  const { t } = useI18n();
  return (
    <View className="rounded-xl border border-border bg-card p-4">
      <View className="flex-row items-start gap-3">
        <View
          className={
            overLimit
              ? "h-9 w-9 items-center justify-center rounded-xl bg-destructive/10"
              : "h-9 w-9 items-center justify-center rounded-xl bg-primary/10"
          }
        >
          <UiIcon
            as={icon}
            className={overLimit ? "text-destructive" : "text-primary"}
            size={18}
          />
        </View>
        <View className="flex-1">
          <Text className="text-foreground text-base font-semibold">{title}</Text>
          <Text className="text-muted-foreground text-sm mt-1">
            {description}
          </Text>
        </View>
      </View>
      <View className="mt-4 flex-row items-end justify-between gap-3">
        <Text className="text-foreground text-2xl font-semibold">{used}</Text>
        <Text className="text-muted-foreground text-sm mb-1">
          {formatCopy(t("billing.usedOfLimit"), { limit })}
        </Text>
      </View>
      <View className="h-2 overflow-hidden rounded-full bg-muted mt-3">
        <View
          className={overLimit ? "h-full bg-destructive" : "h-full bg-primary"}
          style={{ width: `${Math.min(percent, 100)}%` }}
        />
      </View>
      <View className="mt-2 flex-row items-center justify-between">
        <Text className="text-muted-foreground text-xs">
          {formatPercent(percent)}
        </Text>
        {overLimit ? (
          <Text className="text-destructive text-xs font-medium">
            {t("billing.overLimit.badge")}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function PeriodCard({
  usage,
  formatters,
}: {
  usage: BillingUsageResponse;
  formatters: BillingFormatters;
}) {
  const { t } = useI18n();
  const period = formatBillingPeriod(usage.entitlement, formatters);
  return (
    <View className="rounded-xl border border-border bg-card p-4">
      <View className="flex-row items-center gap-2 mb-2">
        <UiIcon as={CalendarRange} className="text-primary" size={18} />
        <Text className="text-foreground text-base font-semibold">
          {t("billing.period")}
        </Text>
      </View>
      <MetricRow label={t("billing.periodStart")} value={period.start} />
      <MetricRow label={t("billing.periodEnd")} value={period.end} />
      <MetricRow
        label={t("billing.maxFileSize")}
        value={formatQuotaBytes(
          usage.quotas.maxFileBytes,
          formatters,
          t("billing.unlimited"),
        )}
      />
      <MetricRow
        label={t("billing.workspaceSnapshot")}
        value={
          usage.usage.workspaceSnapshotAt
            ? formatters.dateTime(usage.usage.workspaceSnapshotAt)
            : t("billing.workspaceSnapshotPending")
        }
      />
    </View>
  );
}

function AiUsageDetailCard({
  usage,
  formatters,
}: {
  usage: BillingUsageResponse;
  formatters: BillingFormatters;
}) {
  const { t } = useI18n();
  return (
    <View className="rounded-xl border border-border bg-card p-4">
      <View className="flex-row items-center gap-2 mb-2">
        <UiIcon as={Database} className="text-primary" size={18} />
        <Text className="text-foreground text-base font-semibold">
          {t("billing.aiUsageDetail")}
        </Text>
      </View>
      <MetricRow
        label={t("billing.aiRuns")}
        value={formatters.integer(usage.usage.aiRunCount)}
      />
      <MetricRow
        label={t("billing.aiCost")}
        value={formatters.usd(usage.usage.aiCost)}
      />
      <MetricRow
        label={t("billing.aiInputTokens")}
        value={formatters.integer(usage.usage.aiInputTokens)}
      />
      <MetricRow
        label={t("billing.aiOutputTokens")}
        value={formatters.integer(usage.usage.aiOutputTokens)}
      />
      <MetricRow
        label={t("billing.aiCacheReadTokens")}
        value={formatters.integer(usage.usage.aiCacheReadTokens)}
      />
    </View>
  );
}

function HistoryCard() {
  const { t } = useI18n();
  return (
    <View className="rounded-xl border border-border bg-card p-4">
      <Text className="text-foreground text-base font-semibold">
        {t("billing.history")}
      </Text>
      <Text className="text-muted-foreground text-sm mt-2">
        {t("billing.noUsageYet")}
      </Text>
    </View>
  );
}

function MetricRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
      <Text className="text-muted-foreground text-sm flex-1">{label}</Text>
      <Text className="text-foreground text-sm font-medium text-right flex-1">
        {value}
      </Text>
    </View>
  );
}

function StateCard({
  icon,
  title,
  description,
  children,
}: {
  icon: typeof AlertTriangle;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <View className="rounded-xl border border-border bg-card p-4">
      <View className="flex-row items-start gap-3">
        <UiIcon as={icon} className="text-destructive" size={20} />
        <View className="flex-1">
          <Text className="text-foreground text-base font-semibold">{title}</Text>
          <Text className="text-muted-foreground text-sm mt-1">
            {description}
          </Text>
          {children ? <View className="mt-4">{children}</View> : null}
        </View>
      </View>
    </View>
  );
}

function ActionButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      className={`min-h-11 items-center justify-center rounded-xl border border-primary bg-primary px-4 py-3 active:opacity-80 ${
        disabled ? "opacity-45" : ""
      }`}
    >
      <Text className="text-primary-foreground text-sm font-semibold">
        {label}
      </Text>
    </Pressable>
  );
}

function useBillingUsage() {
  return useQuery({
    queryKey: ["billing-usage"],
    queryFn: async (): Promise<BillingUsageResponse> => {
      const response = await api.get<BillingUsageResponse>("/billing/usage");
      return BillingUsageResponseSchema.parse(response);
    },
    staleTime: 30_000,
  });
}

function usagePercent(used: number, limit: number): number {
  if (limit <= 0) return used > 0 ? 100 : 0;
  return Math.max(0, (used / limit) * 100);
}

function formatPercent(value: number): string {
  return `${Math.round(Math.min(value, 999))}%`;
}

function formatBytes(
  bytes: number,
  formatters: { bytes: (value: number, unitIndex: number) => string },
): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${formatters.bytes(value, unitIndex)} ${units[unitIndex]}`;
}

function formatQuotaBytes(
  bytes: number,
  formatters: { bytes: (value: number, unitIndex: number) => string },
  unlimitedLabel: string,
): string {
  return isUnlimitedBillingQuota(bytes)
    ? unlimitedLabel
    : formatBytes(bytes, formatters);
}

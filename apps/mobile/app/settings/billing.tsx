/* oxlint-disable react-doctor/query-mutation-missing-invalidation -- checkout and portal mutations only request external redirect URLs; they do not mutate local cached billing state. */
import {
  BillingRedirectResponseSchema,
  BillingUsageResponseSchema,
  type BillingPlan,
  type BillingUsageResponse,
  type PaidBillingPlan,
} from "@liaoran/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarRange,
  CreditCard,
  Database,
  Gauge,
  HardDrive,
  Sparkles,
} from "lucide-react-native";
import { useMemo, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../src/api/client";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { useI18n } from "../../src/lib/i18n";

const PLAN_LABELS: Record<BillingPlan, string> = {
  free: "Free",
  pro: "Pro",
  max: "Max",
};

export default function BillingSettingsScreen() {
  const { t, locale } = useI18n();
  const usage = useBillingUsage();

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <UiIcon as={ArrowLeft} className="text-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("billing.title")}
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
        <BillingContent usage={usage.data} locale={locale} />
      ) : null}
    </SafeAreaView>
  );
}

function BillingContent({
  usage,
  locale,
}: {
  usage: BillingUsageResponse;
  locale: string;
}) {
  const { t } = useI18n();
  const checkout = useStartBillingCheckout();
  const portal = useOpenBillingPortal();
  const supportsStripeRedirect = Platform.OS === "web";
  const busy = checkout.isPending || portal.isPending;
  const isPaidMember = usage.entitlement.plan !== "free";
  const canStartCheckout =
    !isPaidMember && usage.billing.checkoutAvailable && !busy;
  const aiPercent = usagePercent(
    usage.usage.aiCreditsUsed,
    usage.quotas.aiCredits,
  );
  const workspacePercent = usagePercent(
    usage.usage.workspaceBytes,
    usage.quotas.workspaceBytes,
  );
  const formatters = useMemo(() => {
    const integer = new Intl.NumberFormat(locale);
    const bytes = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    const wholeBytes = new Intl.NumberFormat(locale, {
      maximumFractionDigits: 0,
    });
    const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
    const dateTime = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    const usd = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 4,
      maximumFractionDigits: 6,
    });

    return {
      integer: (value: number) => integer.format(value),
      usd: (value: number) => usd.format(value),
      bytes: (value: number, unitIndex: number) =>
        (unitIndex === 0 ? wholeBytes : bytes).format(value),
      date: (value: string) => date.format(parseUTC(value)),
      dateTime: (value: string) => dateTime.format(parseUTC(value)),
    };
  }, [locale]);
  const subscriptionNotice = subscriptionStatusNotice(usage, formatters.date, t);

  async function redirectToCheckout(plan: PaidBillingPlan) {
    try {
      const { url } = await checkout.mutateAsync(plan);
      await WebBrowser.openBrowserAsync(url);
    } catch (error) {
      Alert.alert(
        t("billing.checkoutFailed"),
        error instanceof Error ? error.message : undefined,
      );
    }
  }

  async function redirectToPortal() {
    try {
      const { url } = await portal.mutateAsync();
      await WebBrowser.openBrowserAsync(url);
    } catch (error) {
      Alert.alert(
        t("billing.portalFailed"),
        error instanceof Error ? error.message : undefined,
      );
    }
  }

  return (
    <ScrollView className="flex-1">
      <View className="px-4 pt-5 pb-10 gap-4">
        <View className="rounded-xl border border-border bg-card p-4">
          <View className="flex-row items-start gap-3">
            <View className="h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
              <UiIcon as={Gauge} className="text-primary" size={20} />
            </View>
            <View className="flex-1">
              <Text className="text-muted-foreground text-xs font-medium">
                {t("billing.currentPlan")}
              </Text>
              <Text className="text-foreground text-2xl font-semibold mt-1">
                {PLAN_LABELS[usage.entitlement.plan]}
              </Text>
              <Text className="text-muted-foreground text-sm mt-2">
                {t("billing.description")}
              </Text>
            </View>
          </View>
        </View>

        {(usage.overLimit.aiCredits || usage.overLimit.workspaceBytes) && (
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
        )}

        <UsageCard
          icon={Sparkles}
          title={t("billing.aiCredits")}
          description={t("billing.aiCreditsDescription")}
          used={formatters.integer(usage.usage.aiCreditsUsed)}
          limit={formatters.integer(usage.quotas.aiCredits)}
          percent={aiPercent}
          overLimit={usage.overLimit.aiCredits}
        />

        <UsageCard
          icon={HardDrive}
          title={t("billing.workspace")}
          description={t("billing.workspaceDescription")}
          used={formatBytes(usage.usage.workspaceBytes, formatters)}
          limit={formatBytes(usage.quotas.workspaceBytes, formatters)}
          percent={workspacePercent}
          overLimit={usage.overLimit.workspaceBytes}
        />

        <View className="rounded-xl border border-border bg-card p-4">
          <View className="flex-row items-center gap-2 mb-2">
            <UiIcon as={CalendarRange} className="text-primary" size={18} />
            <Text className="text-foreground text-base font-semibold">
              {t("billing.period")}
            </Text>
          </View>
          <MetricRow
            label={t("billing.periodStart")}
            value={formatters.date(usage.entitlement.currentPeriodStart)}
          />
          <MetricRow
            label={t("billing.periodEnd")}
            value={formatters.date(usage.entitlement.currentPeriodEnd)}
          />
          <MetricRow
            label={t("billing.maxFileSize")}
            value={formatBytes(usage.quotas.maxFileBytes, formatters)}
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

        <View className="rounded-xl border border-border bg-card p-4">
          <View className="flex-row items-center gap-2">
            <UiIcon as={CreditCard} className="text-primary" size={18} />
            <Text className="text-foreground text-base font-semibold">
              {t("billing.upgrade.title")}
            </Text>
          </View>

          {supportsStripeRedirect ? (
            <View className="mt-4 gap-2">
              <Text className="text-muted-foreground text-sm mb-1">
                {t("billing.upgrade.description")}
              </Text>
              {subscriptionNotice ? (
                <Text className="text-muted-foreground text-sm mb-1">
                  {subscriptionNotice}
                </Text>
              ) : null}
              <ActionButton
                label={
                  checkout.isPending
                    ? t("billing.redirecting")
                    : t("billing.upgradePro")
                }
                disabled={!canStartCheckout}
                onPress={() => void redirectToCheckout("pro")}
              />
              <ActionButton
                label={t("billing.upgradeMax")}
                variant="outline"
                disabled={!canStartCheckout}
                onPress={() => void redirectToCheckout("max")}
              />
              {usage.billing.portalAvailable ? (
                <ActionButton
                  label={
                    portal.isPending
                      ? t("billing.redirecting")
                      : t("billing.manageBilling")
                  }
                  variant="ghost"
                  disabled={busy}
                  onPress={() => void redirectToPortal()}
                />
              ) : null}
              {!isPaidMember && !usage.billing.checkoutAvailable ? (
                <Text className="text-muted-foreground text-xs mt-1">
                  {t("billing.checkoutUnavailable")}
                </Text>
              ) : null}
            </View>
          ) : (
            <View className="mt-4 rounded-lg border border-border bg-muted/20 p-3">
              <Text className="text-foreground text-sm font-semibold">
                {t("billing.nativeSubscription.title")}
              </Text>
              <Text className="text-muted-foreground text-sm mt-1">
                {t("billing.nativeSubscription.description")}
              </Text>
            </View>
          )}
        </View>
      </View>
    </ScrollView>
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
          {t("billing.usedOfLimit").replace("{limit}", limit)}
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
  variant = "primary",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: "primary" | "outline" | "ghost";
}) {
  const buttonClassName =
    variant === "primary"
      ? "bg-primary border-primary"
      : variant === "outline"
        ? "bg-background border-border"
        : "bg-transparent border-transparent";
  const textClassName =
    variant === "primary" ? "text-primary-foreground" : "text-foreground";

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      className={`min-h-11 items-center justify-center rounded-xl border px-4 py-3 active:opacity-80 ${buttonClassName} ${
        disabled ? "opacity-45" : ""
      }`}
    >
      <Text className={`text-sm font-semibold ${textClassName}`}>{label}</Text>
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

function useStartBillingCheckout() {
  return useMutation({
    mutationFn: async (plan: PaidBillingPlan) => {
      const response = await api.post("/billing/checkout", { plan });
      return BillingRedirectResponseSchema.parse(response);
    },
  });
}

function useOpenBillingPortal() {
  return useMutation({
    mutationFn: async () => {
      const response = await api.post("/billing/portal");
      return BillingRedirectResponseSchema.parse(response);
    },
  });
}

function subscriptionStatusNotice(
  usage: BillingUsageResponse,
  formatDate: (value: string) => string,
  t: ReturnType<typeof useI18n>["t"],
): string | null {
  const subscription = usage.billing.subscription;
  if (!subscription) return null;
  if (subscription.cancelAtPeriodEnd) {
    return t("billing.subscriptionCancelsAt").replace(
      "{date}",
      formatDate(subscription.currentPeriodEnd),
    );
  }
  if (subscription.status === "canceled" || subscription.status === "cancelled") {
    return t("billing.subscriptionCanceled");
  }
  return usage.entitlement.plan !== "free"
    ? t("billing.subscriptionActive")
    : null;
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

function parseUTC(value: string | Date): Date {
  if (value instanceof Date) return value;
  if (!value.endsWith("Z") && !value.includes("+")) {
    return new Date(`${value}Z`);
  }
  return new Date(value);
}

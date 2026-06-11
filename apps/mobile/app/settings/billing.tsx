/* oxlint-disable react-doctor/query-mutation-missing-invalidation -- checkout and portal mutations only request external redirect URLs; they do not mutate local cached billing state. */
import {
  BillingRedirectResponseSchema,
  BillingUsageResponseSchema,
  RevenueCatBillingConfigResponseSchema,
  RevenueCatBillingSyncResponseSchema,
  createBillingFormatters,
  formatBillingPeriod,
  type BillingFormatters,
  type BillingPlan,
  type BillingUsageResponse,
  type PaidBillingPlan,
  type RevenueCatBillingConfigResponse,
} from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { useMemo, useState, type ReactNode } from "react";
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
import { formatCopy } from "../../src/lib/i18n-format";
import {
  REVENUECAT_PACKAGE_OPTIONS,
  type RevenueCatPackageIdentifier,
  isNativeRevenueCatPlatform,
  presentRevenueCatCustomerCenter,
  purchaseRevenueCatPackage,
  restoreRevenueCatPurchases,
} from "../../src/lib/revenuecat";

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
  const queryClient = useQueryClient();
  const checkout = useStartBillingCheckout();
  const portal = useOpenBillingPortal();
  const revenueCatConfig = useRevenueCatBillingConfig();
  const revenueCatSync = useSyncRevenueCatBilling();
  const [nativeActionPending, setNativeActionPending] = useState(false);
  const supportsStripeRedirect = Platform.OS === "web";
  const supportsNativeSubscription = isNativeRevenueCatPlatform();
  const nativeBusy = nativeActionPending || revenueCatSync.isPending;
  const aiPercent = usagePercent(
    usage.usage.aiCreditsUsed,
    usage.quotas.aiCredits,
  );
  const workspacePercent = usagePercent(
    usage.usage.workspaceBytes,
    usage.quotas.workspaceBytes,
  );
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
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

  async function syncRevenueCatBilling() {
    await revenueCatSync.mutateAsync();
    await queryClient.invalidateQueries({ queryKey: ["billing-usage"] });
  }

  // Shared guard/sync/alert flow for native RevenueCat actions.
  // `run` reports whether server-side billing state may have changed; a
  // canceled purchase skips the sync and usage refetch entirely.
  async function runNativeAction(input: {
    failedTitle: string;
    run: (
      config: RevenueCatBillingConfigResponse,
    ) => Promise<{ sync: boolean }>;
    onSynced?: () => void;
  }) {
    const config = revenueCatConfig.data;
    if (!config?.available) return;
    setNativeActionPending(true);
    try {
      const { sync } = await input.run(config);
      if (sync) {
        await syncRevenueCatBilling();
        input.onSynced?.();
      }
    } catch (error) {
      Alert.alert(
        input.failedTitle,
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      setNativeActionPending(false);
    }
  }

  const purchaseNativePackage = (packageIdentifier: RevenueCatPackageIdentifier) =>
    runNativeAction({
      failedTitle: t("billing.nativeSubscription.purchaseFailed"),
      run: async (config) => ({
        sync: (await purchaseRevenueCatPackage(config, packageIdentifier))
          .purchased,
      }),
    });

  const restoreNativePurchase = () =>
    runNativeAction({
      failedTitle: t("billing.nativeSubscription.restoreFailed"),
      run: async (config) => {
        await restoreRevenueCatPurchases(config);
        return { sync: true };
      },
      onSynced: () => Alert.alert(t("billing.nativeSubscription.synced")),
    });

  const openNativeCustomerCenter = () =>
    runNativeAction({
      failedTitle: t("billing.nativeSubscription.customerCenterFailed"),
      run: async (config) => {
        await presentRevenueCatCustomerCenter(config);
        return { sync: true };
      },
    });

  return (
    <ScrollView className="flex-1">
      <View className="px-4 pt-5 pb-10 gap-4">
        <PlanSummaryCard plan={usage.entitlement.plan} />

        {(usage.overLimit.aiCredits || usage.overLimit.workspaceBytes) && (
          <OverLimitNotice />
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

        <PeriodCard usage={usage} formatters={formatters} />

        <AiUsageDetailCard usage={usage} formatters={formatters} />

        <UpgradeCard>
          {supportsStripeRedirect ? (
            <StripeBillingActions
              usage={usage}
              checkoutPending={checkout.isPending}
              portalPending={portal.isPending}
              subscriptionNotice={subscriptionNotice}
              onCheckout={redirectToCheckout}
              onOpenPortal={redirectToPortal}
            />
          ) : supportsNativeSubscription ? (
            <NativeBillingActions
              usage={usage}
              nativeBusy={nativeBusy}
              configLoading={revenueCatConfig.isLoading}
              configAvailable={revenueCatConfig.data?.available === true}
              subscriptionNotice={subscriptionNotice}
              onPurchase={purchaseNativePackage}
              onRestore={restoreNativePurchase}
              onCustomerCenter={openNativeCustomerCenter}
            />
          ) : (
            <UnsupportedNativeBillingInfo />
          )}
        </UpgradeCard>
      </View>
    </ScrollView>
  );
}

function PlanSummaryCard({ plan }: { plan: BillingPlan }) {
  const { t } = useI18n();
  return (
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
            {PLAN_LABELS[plan]}
          </Text>
          <Text className="text-muted-foreground text-sm mt-2">
            {t("billing.description")}
          </Text>
        </View>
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

function UpgradeCard({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <View className="rounded-xl border border-border bg-card p-4">
      <View className="flex-row items-center gap-2">
        <UiIcon as={CreditCard} className="text-primary" size={18} />
        <Text className="text-foreground text-base font-semibold">
          {t("billing.upgrade.title")}
        </Text>
      </View>

      {children}
    </View>
  );
}

function StripeBillingActions({
  usage,
  checkoutPending,
  portalPending,
  subscriptionNotice,
  onCheckout,
  onOpenPortal,
}: {
  usage: BillingUsageResponse;
  checkoutPending: boolean;
  portalPending: boolean;
  subscriptionNotice: string | null;
  onCheckout: (plan: PaidBillingPlan) => Promise<void>;
  onOpenPortal: () => Promise<void>;
}) {
  const { t } = useI18n();
  const isPaidMember = usage.entitlement.plan !== "free";
  const busy = checkoutPending || portalPending;
  const canStartCheckout =
    !isPaidMember && usage.billing.checkoutAvailable && !busy;
  return (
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
        label={checkoutPending ? t("billing.redirecting") : t("billing.upgradePro")}
        disabled={!canStartCheckout}
        onPress={() => void onCheckout("pro")}
      />
      <ActionButton
        label={t("billing.upgradeMax")}
        variant="outline"
        disabled={!canStartCheckout}
        onPress={() => void onCheckout("max")}
      />
      {usage.billing.portalAvailable ? (
        <ActionButton
          label={portalPending ? t("billing.redirecting") : t("billing.manageBilling")}
          variant="ghost"
          disabled={busy}
          onPress={() => void onOpenPortal()}
        />
      ) : null}
      {!isPaidMember && !usage.billing.checkoutAvailable ? (
        <Text className="text-muted-foreground text-xs mt-1">
          {t("billing.checkoutUnavailable")}
        </Text>
      ) : null}
    </View>
  );
}

function NativeBillingActions({
  usage,
  nativeBusy,
  configLoading,
  configAvailable,
  subscriptionNotice,
  onPurchase,
  onRestore,
  onCustomerCenter,
}: {
  usage: BillingUsageResponse;
  nativeBusy: boolean;
  configLoading: boolean;
  configAvailable: boolean;
  subscriptionNotice: string | null;
  onPurchase: (packageIdentifier: RevenueCatPackageIdentifier) => Promise<void>;
  onRestore: () => Promise<void>;
  onCustomerCenter: () => Promise<void>;
}) {
  const { t } = useI18n();
  const isPaidMember = usage.entitlement.plan !== "free";
  return (
    <View className="mt-4 gap-2">
      <Text className="text-muted-foreground text-sm mb-1">
        {t("billing.nativeSubscription.description")}
      </Text>
      {subscriptionNotice ? (
        <Text className="text-muted-foreground text-sm mb-1">
          {subscriptionNotice}
        </Text>
      ) : null}
      {configLoading ? (
        <View className="min-h-11 items-center justify-center">
          <ActivityIndicator />
        </View>
      ) : configAvailable ? (
        <>
          {!isPaidMember ? (
            REVENUECAT_PACKAGE_OPTIONS.map((option) => (
              <ActionButton
                key={option.identifier}
                label={
                  nativeBusy
                    ? t("billing.nativeSubscription.processing")
                    : t(option.labelKey)
                }
                variant={option.plan === "max" ? "outline" : "primary"}
                disabled={nativeBusy}
                onPress={() => void onPurchase(option.identifier)}
              />
            ))
          ) : (
            <Text className="text-muted-foreground text-sm">
              {formatCopy(t("billing.nativeSubscription.active"), {
                plan: PLAN_LABELS[usage.entitlement.plan],
              })}
            </Text>
          )}
          <ActionButton
            label={t("billing.nativeSubscription.customerCenter")}
            variant={isPaidMember ? "primary" : "outline"}
            disabled={nativeBusy}
            onPress={() => void onCustomerCenter()}
          />
          <ActionButton
            label={t("billing.nativeSubscription.restore")}
            variant="ghost"
            disabled={nativeBusy}
            onPress={() => void onRestore()}
          />
        </>
      ) : (
        <Text className="text-muted-foreground text-xs">
          {t("billing.nativeSubscription.unavailable")}
        </Text>
      )}
    </View>
  );
}

function UnsupportedNativeBillingInfo() {
  const { t } = useI18n();
  return (
    <View className="mt-4 rounded-lg border border-border bg-muted/20 p-3">
      <Text className="text-foreground text-sm font-semibold">
        {t("billing.nativeSubscription.title")}
      </Text>
      <Text className="text-muted-foreground text-sm mt-1">
        {t("billing.nativeSubscription.description")}
      </Text>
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

function useRevenueCatBillingConfig() {
  return useQuery({
    queryKey: ["billing-revenuecat-config"],
    enabled: isNativeRevenueCatPlatform(),
    queryFn: async (): Promise<RevenueCatBillingConfigResponse> => {
      const response = await api.get<RevenueCatBillingConfigResponse>(
        "/billing/revenuecat/config",
      );
      return RevenueCatBillingConfigResponseSchema.parse(response);
    },
    staleTime: 60_000,
  });
}

function useSyncRevenueCatBilling() {
  return useMutation({
    mutationFn: async () => {
      const response = await api.post("/billing/revenuecat/sync");
      return RevenueCatBillingSyncResponseSchema.parse(response);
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
    return formatCopy(t("billing.subscriptionCancelsAt"), {
      date: formatDate(subscription.currentPeriodEnd),
    });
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

/* oxlint-disable react-doctor/query-mutation-missing-invalidation -- checkout mutations only request external redirect URLs; they do not mutate local cached billing state. */
import {
  BillingRedirectResponseSchema,
  BillingUsageResponseSchema,
  RevenueCatBillingConfigResponseSchema,
  RevenueCatBillingSyncResponseSchema,
  type BillingCheckoutRequest,
  type BillingInterval,
  type BillingPlan,
  type BillingUsageResponse,
  type PaidBillingPlan,
  type RevenueCatBillingConfigResponse,
  type TranslationKey,
} from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Gauge,
  Sparkles,
} from "lucide-react-native";
import { useEffect, useState, type ReactNode } from "react";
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
import { api } from "../../../src/api/client";
import { Icon as UiIcon } from "../../../src/components/ui/icon";
import { useI18n } from "../../../src/lib/i18n";
import { formatCopy } from "../../../src/lib/i18n-format";
import { cn } from "../../../src/lib/utils";
import {
  REVENUECAT_PACKAGE_OPTIONS,
  type RevenueCatPackageIdentifier,
  isNativeRevenueCatPlatform,
  purchaseRevenueCatPackage,
} from "../../../src/lib/revenuecat";

const PLAN_LABELS: Record<BillingPlan, string> = {
  free: "Free",
  pro: "Pro",
  max: "Max",
};

const NEXT_PLAN: Partial<Record<BillingPlan, PaidBillingPlan>> = {
  free: "pro",
  pro: "max",
};

type MobilePlanColumn = {
  id: BillingPlan;
  nameKey: TranslationKey;
  priceKey: TranslationKey;
  priceYearlyKey?: TranslationKey;
  billingKey: TranslationKey;
  billingYearlyKey?: TranslationKey;
  ctaKey: TranslationKey;
  featureKeys: TranslationKey[];
};

const PLAN_COLUMNS: MobilePlanColumn[] = [
  {
    id: "free",
    nameKey: "landing.plans.free.name",
    priceKey: "landing.plans.free.price",
    billingKey: "landing.plans.free.billing",
    ctaKey: "landing.plans.free.cta",
    featureKeys: [
      "landing.plans.free.uploadSize",
      "landing.plans.free.workspaceLimit",
      "landing.plans.free.tasksCount",
      "landing.plans.free.skills",
      "landing.plans.free.mcpAccess",
      "landing.plans.free.projectCount",
      "landing.plans.free.liaoranAgent",
      "landing.plans.free.customAgent",
      "landing.plans.free.triageIntelligence",
      "landing.plans.free.agentPlatform",
      "landing.plans.free.sandbox",
    ],
  },
  {
    id: "pro",
    nameKey: "landing.plans.pro.name",
    priceKey: "landing.plans.pro.price",
    priceYearlyKey: "landing.plans.pro.priceYearly",
    billingKey: "landing.plans.pro.billing",
    billingYearlyKey: "landing.plans.pro.billingYearly",
    ctaKey: "landing.plans.pro.cta",
    featureKeys: [
      "landing.plans.pro.includes",
      "landing.plans.pro.uploadSize",
      "landing.plans.pro.workspaceLimit",
      "landing.plans.pro.tasksCount",
      "landing.plans.pro.skills",
      "landing.plans.pro.mcpAccess",
      "landing.plans.pro.projectCount",
      "landing.plans.pro.liaoranAgent",
      "landing.plans.pro.customAgent",
      "landing.plans.pro.triageIntelligence",
      "landing.plans.pro.agentPlatform",
      "landing.plans.pro.sandbox",
    ],
  },
  {
    id: "max",
    nameKey: "landing.plans.max.name",
    priceKey: "landing.plans.max.price",
    priceYearlyKey: "landing.plans.max.priceYearly",
    billingKey: "landing.plans.max.billing",
    billingYearlyKey: "landing.plans.max.billingYearly",
    ctaKey: "landing.plans.max.cta",
    featureKeys: [
      "landing.plans.max.includes",
      "landing.plans.max.uploadSize",
      "landing.plans.max.workspaceLimit",
      "landing.plans.max.tasksCount",
      "landing.plans.max.skills",
      "landing.plans.max.mcpAccess",
      "landing.plans.max.projectCount",
      "landing.plans.max.liaoranAgent",
      "landing.plans.max.customAgent",
      "landing.plans.max.triageIntelligence",
      "landing.plans.max.agentPlatform",
      "landing.plans.max.sandbox",
    ],
  },
];

export default function BillingSettingsScreen() {
  const { t } = useI18n();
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
        <BillingContent usage={usage.data} />
      ) : null}
    </SafeAreaView>
  );
}

function BillingContent({
  usage,
}: {
  usage: BillingUsageResponse;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const checkout = useStartBillingCheckout();
  const revenueCatConfig = useRevenueCatBillingConfig();
  const revenueCatSync = useSyncRevenueCatBilling();
  const [nativeActionPending, setNativeActionPending] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);
  const [showYearly, setShowYearly] = useState(true);
  const supportsStripeRedirect = Platform.OS === "web";
  const supportsNativeSubscription = isNativeRevenueCatPlatform();
  const nativeBusy = nativeActionPending || revenueCatSync.isPending;
  const nextPlan = NEXT_PLAN[usage.entitlement.plan];
  const upgradePlan = PLAN_COLUMNS.find((plan) => plan.id === nextPlan);
  const billingInterval: BillingInterval = showYearly ? "yearly" : "monthly";

  async function redirectToCheckout(
    plan: PaidBillingPlan,
    interval: BillingInterval,
  ) {
    try {
      const { url } = await checkout.mutateAsync({ plan, interval });
      await WebBrowser.openBrowserAsync(url);
    } catch (error) {
      Alert.alert(
        t("billing.checkoutFailed"),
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

  return (
    <ScrollView className="flex-1">
      <View className="px-4 pt-5 pb-10 gap-4">
        <PlanSummaryCard
          plan={usage.entitlement.plan}
          expanded={plansOpen}
          onTogglePlans={() => setPlansOpen((open) => !open)}
        />

        {plansOpen ? (
          <PlanCatalog
            currentPlan={usage.entitlement.plan}
            checkoutAvailable={
              supportsStripeRedirect
                ? usage.billing.checkoutAvailable
                : supportsNativeSubscription &&
                  revenueCatConfig.data?.available === true
            }
            checkoutPending={checkout.isPending || nativeBusy}
            showYearly={showYearly}
            onToggleYearly={() => setShowYearly((value) => !value)}
            onSelectPlan={(plan) => {
              if (supportsStripeRedirect) {
                void redirectToCheckout(plan, billingInterval);
                return;
              }
              if (supportsNativeSubscription) {
                void purchaseNativePackage(
                  revenueCatPackageForPlan(plan, billingInterval),
                );
              }
            }}
          />
        ) : null}

        {nextPlan && upgradePlan ? (
          <NextPlanCard
            plan={upgradePlan}
            checkoutPending={checkout.isPending || nativeBusy}
            checkoutAvailable={
              supportsStripeRedirect
                ? usage.billing.checkoutAvailable
                : supportsNativeSubscription &&
                  revenueCatConfig.data?.available === true
            }
            interval={billingInterval}
            showYearly={showYearly}
            onToggleYearly={() => setShowYearly((value) => !value)}
            onStripeCheckout={
              supportsStripeRedirect
                ? () => void redirectToCheckout(nextPlan, billingInterval)
                : undefined
            }
            onNativePurchase={
              supportsNativeSubscription
                ? () =>
                    void purchaseNativePackage(
                      revenueCatPackageForPlan(nextPlan, billingInterval),
                    )
                : undefined
            }
          />
        ) : null}

        <UsageLinkCard />
      </View>
    </ScrollView>
  );
}

function PlanSummaryCard({
  plan,
  expanded,
  onTogglePlans,
}: {
  plan: BillingPlan;
  expanded: boolean;
  onTogglePlans: () => void;
}) {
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
      <Pressable
        onPress={onTogglePlans}
        className="mt-4 min-h-10 flex-row items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 py-2 active:opacity-80"
      >
        <Text className="text-foreground text-sm font-semibold">
          {t("billing.managePlan")}
        </Text>
        <UiIcon
          as={expanded ? ChevronUp : ChevronDown}
          className="text-muted-foreground"
          size={16}
        />
      </Pressable>
    </View>
  );
}

function PlanCatalog({
  currentPlan,
  checkoutAvailable,
  checkoutPending,
  showYearly,
  onToggleYearly,
  onSelectPlan,
}: {
  currentPlan: BillingPlan;
  checkoutAvailable: boolean;
  checkoutPending: boolean;
  showYearly: boolean;
  onToggleYearly: () => void;
  onSelectPlan: (plan: PaidBillingPlan) => void;
}) {
  const [collapsedPlans, setCollapsedPlans] = useState<
    Partial<Record<BillingPlan, boolean>>
  >({});

  useEffect(() => {
    setCollapsedPlans((previous) =>
      previous[currentPlan] === undefined
        ? { ...previous, [currentPlan]: true }
        : previous,
    );
  }, [currentPlan]);

  return (
    <View className="gap-3">
      {PLAN_COLUMNS.map((plan) => (
        <PlanCatalogCard
          key={plan.id}
          plan={plan}
          current={plan.id === currentPlan}
          checkoutAvailable={checkoutAvailable}
          checkoutPending={checkoutPending}
          showYearly={showYearly}
          collapsed={collapsedPlans[plan.id] === true}
          onToggleCollapsed={() =>
            setCollapsedPlans((previous) => ({
              ...previous,
              [plan.id]: !(previous[plan.id] === true),
            }))
          }
          onToggleYearly={onToggleYearly}
          onSelectPlan={onSelectPlan}
        />
      ))}
    </View>
  );
}

function PlanCatalogCard({
  plan,
  current,
  checkoutAvailable,
  checkoutPending,
  showYearly,
  collapsed,
  onToggleCollapsed,
  onToggleYearly,
  onSelectPlan,
}: {
  plan: MobilePlanColumn;
  current: boolean;
  checkoutAvailable: boolean;
  checkoutPending: boolean;
  showYearly: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onToggleYearly: () => void;
  onSelectPlan: (plan: PaidBillingPlan) => void;
}) {
  const { t } = useI18n();
  const priceKey = showYearly && plan.priceYearlyKey ? plan.priceYearlyKey : plan.priceKey;
  const billingKey =
    showYearly && plan.billingYearlyKey ? plan.billingYearlyKey : plan.billingKey;
  const canSubscribe = plan.id !== "free" && !current;
  return (
    <View className="rounded-xl border border-border bg-card p-4">
      <View>
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1">
            <Text className="text-foreground text-xl font-semibold">
              {t(plan.nameKey)}
            </Text>
          </View>
          <View className="flex-row items-center gap-2">
            {current ? (
              <View className="rounded-full border border-border px-2 py-1">
                <Text className="text-muted-foreground text-sm font-normal">
                  {t("billing.currentPlan")}
                </Text>
              </View>
            ) : null}
            <Pressable
              onPress={onToggleCollapsed}
              accessibilityRole="button"
              accessibilityState={{ expanded: !collapsed }}
              hitSlop={8}
              className="h-8 w-8 items-center justify-center rounded-lg border border-border bg-background active:opacity-80"
            >
              <UiIcon
                as={collapsed ? ChevronDown : ChevronUp}
                className="text-muted-foreground"
                size={16}
              />
            </Pressable>
          </View>
        </View>
        <View className="mt-3 flex-row items-center justify-between gap-3">
          <Text className="min-w-0 flex-1 text-foreground text-2xl font-semibold">
            {t(priceKey)}
            {plan.id !== "free" ? (
              <Text className="text-muted-foreground text-sm font-normal">
                {t("landing.plans.perMonthSuffix")}{" "}
                {t(billingKey)}
              </Text>
            ) : null}
          </Text>
          {plan.id !== "free" ? (
            <BillingIntervalToggle
              showYearly={showYearly}
              onToggleYearly={onToggleYearly}
            />
          ) : null}
        </View>
        {plan.id === "free" ? (
          <Text className="text-muted-foreground text-sm mt-2">
            {t(billingKey)}
          </Text>
        ) : null}
      </View>
      {!collapsed ? (
        <>
          <View className="mt-5 gap-3">
            {plan.featureKeys.map((key) => (
              <FeatureBadgeRow key={key} label={t(key)} />
            ))}
          </View>
          {canSubscribe ? (
            <View className="mt-5">
              <ActionButton
                label={
                  checkoutPending ? t("billing.redirecting") : t(plan.ctaKey)
                }
                disabled={!checkoutAvailable || checkoutPending}
                onPress={() => {
                  if (plan.id !== "free") onSelectPlan(plan.id);
                }}
              />
              {!checkoutAvailable ? (
                <Text className="text-muted-foreground text-xs mt-3">
                  {t("billing.checkoutUnavailable")}
                </Text>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function NextPlanCard({
  plan,
  checkoutPending,
  checkoutAvailable,
  showYearly,
  onToggleYearly,
  onStripeCheckout,
  onNativePurchase,
}: {
  plan: MobilePlanColumn;
  checkoutPending: boolean;
  checkoutAvailable: boolean;
  interval: BillingInterval;
  showYearly: boolean;
  onToggleYearly: () => void;
  onStripeCheckout?: () => void;
  onNativePurchase?: () => void;
}) {
  const { t } = useI18n();
  const action = onStripeCheckout ?? onNativePurchase;
  const priceKey = showYearly && plan.priceYearlyKey ? plan.priceYearlyKey : plan.priceKey;
  const billingKey =
    showYearly && plan.billingYearlyKey ? plan.billingYearlyKey : plan.billingKey;
  return (
    <View className="rounded-xl border border-border bg-card p-4">
      <Text className="text-foreground text-base font-semibold">
        {formatCopy(t("billing.upgradeToPlan"), { plan: t(plan.nameKey) })}
      </Text>
      <View className="mt-3 flex-row items-center justify-between gap-3">
        <Text className="min-w-0 flex-1 text-foreground text-2xl font-semibold">
          {t(priceKey)}
          <Text className="text-muted-foreground text-sm font-normal">
            {t("landing.plans.perMonthSuffix")}{" "}
            {t(billingKey)}
          </Text>
        </Text>
        <BillingIntervalToggle
          showYearly={showYearly}
          onToggleYearly={onToggleYearly}
        />
      </View>
      <View className="mt-5 gap-3">
        {plan.featureKeys.map((key) => (
          <FeatureBadgeRow key={key} label={t(key)} />
        ))}
      </View>
      <View className="mt-5">
        <ActionButton
          label={
            checkoutPending ? t("billing.redirecting") : t("billing.upgradeNow")
          }
          disabled={!checkoutAvailable || checkoutPending || !action}
          onPress={() => action?.()}
        />
      </View>
      {!checkoutAvailable ? (
        <Text className="text-muted-foreground text-xs mt-3">
          {t("billing.checkoutUnavailable")}
        </Text>
      ) : null}
    </View>
  );
}

function BillingIntervalToggle({
  showYearly,
  onToggleYearly,
}: {
  showYearly: boolean;
  onToggleYearly: () => void;
}) {
  const { t } = useI18n();
  return (
    <Pressable
      onPress={onToggleYearly}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: showYearly }}
      className="flex-row items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 active:opacity-80"
    >
      <View
        className={cn(
          "h-4 w-4 items-center justify-center rounded border",
          showYearly
            ? "border-primary bg-primary"
            : "border-border bg-background",
        )}
      >
        {showYearly ? (
          <UiIcon
            as={Check}
            className="text-primary-foreground"
            size={11}
            strokeWidth={3}
          />
        ) : null}
      </View>
      <Text className="text-muted-foreground text-sm font-normal">
        {t("landing.plans.billedYearly")}
      </Text>
    </Pressable>
  );
}

function FeatureBadgeRow({ label }: { label: string }) {
  return (
    <View className="flex-row items-start gap-2">
      <View className="mt-0.5 h-5 w-5 items-center justify-center rounded-full border border-border bg-background">
        <UiIcon as={Check} className="text-muted-foreground" size={13} />
      </View>
      <Text className="text-muted-foreground text-sm leading-5 flex-1">
        {label}
      </Text>
    </View>
  );
}

function UsageLinkCard() {
  const { t } = useI18n();
  return (
    <Pressable
      onPress={() => router.push("/settings/billing/usage")}
      className="rounded-xl border border-border bg-card p-4 active:opacity-80"
    >
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-row items-center gap-3 flex-1">
          <View className="h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
            <UiIcon as={Sparkles} className="text-primary" size={20} />
          </View>
          <View className="flex-1">
            <Text className="text-foreground text-base font-semibold">
              {t("billing.usagePageTitle")}
            </Text>
            <Text className="text-muted-foreground text-sm mt-1">
              {t("billing.usagePageDescription")}
            </Text>
          </View>
        </View>
        <UiIcon as={ChevronRight} className="text-muted-foreground" size={18} />
      </View>
    </Pressable>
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
    mutationFn: async (input: BillingCheckoutRequest) => {
      const response = await api.post("/billing/checkout", input);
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

function revenueCatPackageForPlan(
  plan: PaidBillingPlan,
  interval: BillingInterval,
): RevenueCatPackageIdentifier {
  const option = REVENUECAT_PACKAGE_OPTIONS.find(
    (candidate) =>
      candidate.plan === plan && candidate.identifier.endsWith(`_${interval}`),
  );
  if (!option) {
    throw new Error(`Missing RevenueCat package for ${plan} ${interval}.`);
  }
  return option.identifier;
}

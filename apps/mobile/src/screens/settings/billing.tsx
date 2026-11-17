import {
  activeBillingSubscription,
  BillingRedirectResponseSchema,
  createBillingFormatters,
  formatPlanCardFeature,
  formatPlanIncludes,
  isPlanUpgrade,
  PLAN_CATALOG,
  PLAN_RANK,
  RevenueCatBillingConfigResponseSchema,
  RevenueCatBillingSyncResponseSchema,
  type BillingCheckoutRequest,
  type BillingInterval,
  type BillingPlan,
  type BillingUsageResponse,
  type PaidBillingPlan,
  type PlanCatalogEntry,
  type PlanQuotasResponse,
  type RevenueCatBillingConfigResponse,
  type TranslationKey,
} from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Gauge,
} from "lucide-react-native";
import { useEffect, useMemo, useState, type ReactNode } from "react";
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
import { useSpaceApi } from "../../lib/space-api";
import {
  canManageSpaceBilling,
  useSpaceSnapshot,
} from "../../stores/space-store";
import { CreditsCard } from "../../components/billing/credits-card";
import { consumeBillingPlans } from "../../stores/billing-ui";
import { Icon as UiIcon } from "../../components/ui/icon";
import { useI18n } from "../../lib/i18n";
import { useSettingsNavigation } from "../../lib/settings-navigation";
import { useBillingUsage } from "../../lib/use-billing";
import { supportsStripeBilling } from "../../lib/billing-policy";
import { cn } from "../../lib/utils";
import {
  LegacyAppStoreSubscriptionError,
  type RevenueCatPackageIdentifier,
  isRevenueCatConfiguredForCurrentPlatform,
  isNativeRevenueCatPlatform,
  presentRevenueCatCustomerCenter,
  purchaseRevenueCatPackage,
  revenueCatPackageForPlan,
  loadRevenueCatProducts,
  restoreRevenueCatPurchases,
  type NativeSubscriptionProduct,
} from "../../lib/revenuecat";
import { LegalLinks } from "../../components/legal-links";

const PLAN_LABELS: Record<BillingPlan, string> = {
  free: "Free",
  pro: "Pro",
  max: "Max",
};

const REVENUECAT_NATIVE_STORE_PLATFORM = {
  app_store: "ios",
  play_store: "android",
} as const;

function actionLabelFor(
  currentPlan: BillingPlan,
  targetPlan: BillingPlan,
): TranslationKey {
  if (targetPlan === "free" && currentPlan !== "free") {
    return "billing.cancelSubscription";
  }
  return PLAN_RANK[targetPlan] < PLAN_RANK[currentPlan]
    ? "billing.downgradePlan"
    : "billing.upgradePlan";
}

export default function BillingSettingsScreen() {
  const { back: safeBack } = useSettingsNavigation();
  const { t } = useI18n();
  const usage = useBillingUsage();

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => safeBack("/(tabs)/settings")} hitSlop={8}>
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

function BillingContent({ usage }: { usage: BillingUsageResponse }) {
  const { space } = useSpaceSnapshot();
  const organization = space?.kind === "organization";
  const canManage = canManageSpaceBilling();
  const { t, locale } = useI18n();
  const checkout = useStartBillingCheckout();
  const portal = useOpenBillingPortal();
  const revenueCatConfig = useRevenueCatBillingConfig();
  const nativeProducts = useQuery({
    queryKey: ["billing-store-products", revenueCatConfig.data?.appUserId],
    enabled:
      !organization &&
      isNativeRevenueCatPlatform() &&
      isRevenueCatConfiguredForCurrentPlatform(revenueCatConfig.data),
    queryFn: () => loadRevenueCatProducts(revenueCatConfig.data!),
    staleTime: 60_000,
  });
  const revenueCatSync = useSyncRevenueCatBilling();
  const [nativeActionPending, setNativeActionPending] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);
  const [showYearly, setShowYearly] = useState(true);

  useEffect(() => {
    if (consumeBillingPlans()) setPlansOpen(true);
  }, []);
  const supportsStripeRedirect =
    canManage && supportsStripeBilling(Platform.OS, organization);
  const supportsNativeSubscription =
    canManage && !organization && isNativeRevenueCatPlatform();
  const canPurchase = supportsStripeRedirect || supportsNativeSubscription;
  const subscription = activeBillingSubscription(usage.billing.subscription);
  const subscriptionPlan = subscription?.plan ?? "free";
  const revenueCatConfiguredForCurrentPlatform =
    isRevenueCatConfiguredForCurrentPlatform(revenueCatConfig.data);
  const stripeManagedOnNative =
    !supportsStripeRedirect &&
    subscription?.provider === "stripe";
  const currentRevenueCatStore =
    subscription?.provider === "revenuecat"
      ? subscription.providerStore
      : null;
  const currentRevenueCatStorePlatform =
    currentRevenueCatStore === "app_store" ||
    currentRevenueCatStore === "play_store"
      ? REVENUECAT_NATIVE_STORE_PLATFORM[currentRevenueCatStore]
      : null;
  const revenueCatManagedOnOtherStore =
    !supportsStripeRedirect &&
    subscription?.provider === "revenuecat" &&
    currentRevenueCatStorePlatform != null &&
    currentRevenueCatStorePlatform !== Platform.OS;
  const managedOutsideCurrentNativeStore =
    stripeManagedOnNative || revenueCatManagedOnOtherStore;
  const nativeBusy = nativeActionPending || revenueCatSync.isPending;
  const billingInterval: BillingInterval = showYearly ? "yearly" : "monthly";
  const cancellationPending = subscription?.cancelAtPeriodEnd === true;
  const currentRevenueCatProductId =
    subscription?.provider === "revenuecat"
      ? subscription.providerProductId
      : null;
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
  const cancellationDescription =
    cancellationPending && subscription
      ? t("billing.subscriptionCancelsAt").replace(
          "{date}",
          formatters.date(subscription.currentPeriodEnd),
        )
      : null;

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

  async function redirectToPortal() {
    if (!supportsStripeRedirect) return;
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

  async function runNativeAction(input: {
    failedTitle: string;
    run: (
      config: RevenueCatBillingConfigResponse,
    ) => Promise<{ sync: boolean }>;
    onSynced?: () => void;
  }) {
    if (organization || !canManage) return;
    const config = revenueCatConfig.data;
    if (!config || !isRevenueCatConfiguredForCurrentPlatform(config)) {
      Alert.alert(t("billing.nativeSubscription.unavailable"));
      return;
    }
    setNativeActionPending(true);
    try {
      const { sync } = await input.run(config);
      if (sync) {
        await revenueCatSync.mutateAsync();
        input.onSynced?.();
      }
    } catch (error) {
      if (error instanceof LegacyAppStoreSubscriptionError) {
        Alert.alert(t("billing.nativeSubscription.legacySubscriptionNotice"), undefined, [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("billing.nativeSubscription.customerCenter"),
            onPress: () => openNativeCustomerCenter(),
          },
        ]);
        return;
      }
      Alert.alert(
        input.failedTitle,
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      setNativeActionPending(false);
    }
  }

  const purchaseNativePackage = (
    packageIdentifier: RevenueCatPackageIdentifier,
    oldProductIdentifier: string | null = null,
  ) =>
    runNativeAction({
      failedTitle: t("billing.nativeSubscription.purchaseFailed"),
      run: async (config) => ({
        sync: (
          await purchaseRevenueCatPackage(
            config,
            packageIdentifier,
            oldProductIdentifier,
          )
        ).purchased,
      }),
    });

  const purchaseNativePlan = (plan: PaidBillingPlan) => {
    if (
      Platform.OS === "android" &&
      subscriptionPlan !== "free" &&
      !currentRevenueCatProductId
    ) {
      Alert.alert(t("billing.nativeSubscription.productChangeUnavailable"));
      return;
    }

    void purchaseNativePackage(
      revenueCatPackageForPlan(plan, billingInterval),
      subscriptionPlan === "free" ? null : currentRevenueCatProductId,
    );
  };

  const openNativeCustomerCenter = () =>
    runNativeAction({
      failedTitle: t("billing.nativeSubscription.customerCenterFailed"),
      run: async (config) => {
        await presentRevenueCatCustomerCenter(config);
        return { sync: true };
      },
    });

  const showStripeManagedOnWebNotice = () => {
    Alert.alert(
      t("billing.manageInWeb"),
      t("billing.stripeSubscriptionMobileNotice"),
    );
  };

  const showRevenueCatOtherStoreNotice = () => {
    Alert.alert(
      t("billing.manageInOriginalStore"),
      t("billing.nativeSubscription.originalStoreNotice"),
    );
  };

  const manageCurrentPaidPlan =
    !subscription
      ? undefined
      : supportsStripeRedirect
        ? usage.billing.portalAvailable
          ? () => void redirectToPortal()
          : undefined
        : stripeManagedOnNative
          ? showStripeManagedOnWebNotice
          : revenueCatManagedOnOtherStore
            ? showRevenueCatOtherStoreNotice
            : supportsNativeSubscription &&
                revenueCatConfiguredForCurrentPlatform
              ? () => void openNativeCustomerCenter()
              : undefined;

  return (
    <ScrollView className="flex-1">
      <View className="px-4 pt-5 pb-10 gap-4">
        {organization ? (
          <View className="gap-2 rounded-xl border border-border bg-card p-4">
            <Text className="text-foreground font-semibold">{space.name}</Text>
            <Text className="text-muted-foreground text-sm">
              {t("spaces.independentBilling")}
            </Text>
            {!canManage ? (
              <Text className="text-muted-foreground text-sm">
                {t("spaces.ownerRequired")}
              </Text>
            ) : null}
          </View>
        ) : null}
        <PlanSummaryCard
          plan={usage.entitlement.plan}
          cancellationPending={cancellationPending}
          cancellationDescription={cancellationDescription}
          includes={formatPlanIncludes(
            t("billing.planIncludes"),
            usage,
            formatters,
          )}
          expanded={plansOpen}
          onTogglePlans={
            canPurchase ? () => setPlansOpen((open) => !open) : undefined
          }
        />

        {plansOpen && canPurchase ? (
          <PlanCatalog
            nativeProducts={nativeProducts.data}
            nativeCheckout={supportsNativeSubscription}
            currentPlan={usage.entitlement.plan}
            subscriptionPlan={subscriptionPlan}
            cancellationPending={cancellationPending}
            checkoutAvailable={
              supportsStripeRedirect
                ? !subscription
                  ? usage.billing.checkoutAvailable
                  : usage.billing.portalAvailable
                : !managedOutsideCurrentNativeStore &&
                  supportsNativeSubscription &&
                  revenueCatConfiguredForCurrentPlatform
            }
            checkoutPending={
              checkout.isPending || portal.isPending || nativeBusy
            }
            managePending={portal.isPending || nativeBusy}
            manageLabelKey={
              supportsStripeRedirect
                ? "billing.manageBilling"
                : stripeManagedOnNative
                  ? "billing.manageInWeb"
                  : revenueCatManagedOnOtherStore
                    ? "billing.manageInOriginalStore"
                    : "billing.nativeSubscription.customerCenter"
            }
            showYearly={showYearly}
            onToggleYearly={() => setShowYearly((value) => !value)}
            onManagePlan={manageCurrentPaidPlan}
            onSelectPlan={(plan) => {
              if (supportsStripeRedirect) {
                if (!subscription) {
                  void redirectToCheckout(plan, billingInterval);
                  return;
                }
                void redirectToPortal();
                return;
              }
              if (supportsNativeSubscription) {
                if (stripeManagedOnNative) {
                  showStripeManagedOnWebNotice();
                  return;
                }
                if (revenueCatManagedOnOtherStore) {
                  showRevenueCatOtherStoreNotice();
                  return;
                }
                purchaseNativePlan(plan);
              }
            }}
          />
        ) : null}

        <CreditsCard usage={usage} />
        {supportsNativeSubscription ? (
          <ActionButton
            label={t("billing.nativeSubscription.restore")}
            disabled={nativeBusy || !revenueCatConfiguredForCurrentPlatform}
            variant="outline"
            onPress={() =>
              void runNativeAction({
                failedTitle: t("billing.nativeSubscription.restoreFailed"),
                run: async (config) => {
                  await restoreRevenueCatPurchases(config);
                  return { sync: true };
                },
                onSynced: () =>
                  Alert.alert(
                    t("billing.nativeSubscription.restore"),
                    t("billing.nativeSubscription.restored"),
                  ),
              })
            }
          />
        ) : null}
        {nativeProducts.isError ? (
          <ActionButton
            label={t("billing.retry")}
            variant="outline"
            onPress={() => void nativeProducts.refetch()}
          />
        ) : null}
        <LegalLinks />
      </View>
    </ScrollView>
  );
}

function PlanSummaryCard({
  plan,
  cancellationPending,
  cancellationDescription,
  includes,
  expanded,
  onTogglePlans,
}: {
  plan: BillingPlan;
  cancellationPending: boolean;
  cancellationDescription: string | null;
  includes: string;
  expanded: boolean;
  onTogglePlans?: () => void;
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
          {cancellationPending ? (
            <View className="mt-2 self-start rounded-full border border-border px-2 py-1">
              <Text className="text-muted-foreground text-xs font-medium">
                {t("billing.cancellationScheduled")}
              </Text>
            </View>
          ) : null}
          <Text className="text-muted-foreground text-sm mt-2">
            {cancellationDescription ?? t("billing.description")}
          </Text>
          <Text className="text-foreground text-sm font-medium mt-2">
            {includes}
          </Text>
        </View>
      </View>
      {onTogglePlans ? (
        <View className="mt-4 flex-row flex-wrap gap-2">
          <Pressable
            onPress={onTogglePlans}
            className="min-h-10 flex-1 flex-row items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 py-2 active:opacity-80"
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
      ) : null}
    </View>
  );
}

function PlanCatalog({
  nativeProducts,
  nativeCheckout,
  currentPlan,
  subscriptionPlan,
  cancellationPending,
  checkoutAvailable,
  checkoutPending,
  managePending,
  manageLabelKey,
  showYearly,
  onToggleYearly,
  onManagePlan,
  onSelectPlan,
}: {
  nativeProducts?: Partial<
    Record<RevenueCatPackageIdentifier, NativeSubscriptionProduct>
  >;
  nativeCheckout: boolean;
  currentPlan: BillingPlan;
  subscriptionPlan: BillingPlan;
  cancellationPending: boolean;
  checkoutAvailable: boolean;
  checkoutPending: boolean;
  managePending: boolean;
  manageLabelKey: TranslationKey;
  showYearly: boolean;
  onToggleYearly: () => void;
  onManagePlan?: () => void;
  onSelectPlan: (plan: PaidBillingPlan) => void;
}) {
  const { t } = useI18n();
  const [collapsedPlans, setCollapsedPlans] = useState<
    Partial<Record<BillingPlan, boolean>>
  >({});
  const isPlanCollapsed = (plan: BillingPlan) =>
    collapsedPlans[plan] ?? plan === currentPlan;

  return (
    <View className="gap-3">
      {PLAN_CATALOG.map((plan) => (
        <PlanCatalogCard
          nativeProducts={nativeProducts}
          nativeCheckout={nativeCheckout}
          key={plan.id}
          plan={plan}
          currentPlan={currentPlan}
          subscriptionPlan={subscriptionPlan}
          cancellationPending={cancellationPending}
          checkoutAvailable={checkoutAvailable}
          checkoutPending={checkoutPending}
          managePending={managePending}
          manageLabelKey={manageLabelKey}
          showYearly={showYearly}
          collapsed={isPlanCollapsed(plan.id)}
          onToggleCollapsed={() =>
            setCollapsedPlans((previous) => ({
              ...previous,
              [plan.id]: !(previous[plan.id] ?? plan.id === currentPlan),
            }))
          }
          onToggleYearly={onToggleYearly}
          onManagePlan={onManagePlan}
          onSelectPlan={onSelectPlan}
        />
      ))}
      {Platform.OS === "web" ? (
        <Text className="text-muted-foreground text-sm">
          {t("billing.catalog.topupNote")}
        </Text>
      ) : null}
    </View>
  );
}

function PlanCatalogCard({
  nativeProducts,
  nativeCheckout,
  plan,
  currentPlan,
  subscriptionPlan,
  cancellationPending,
  checkoutAvailable,
  checkoutPending,
  managePending,
  manageLabelKey,
  showYearly,
  collapsed,
  onToggleCollapsed,
  onToggleYearly,
  onManagePlan,
  onSelectPlan,
}: {
  nativeProducts?: Partial<
    Record<RevenueCatPackageIdentifier, NativeSubscriptionProduct>
  >;
  nativeCheckout: boolean;
  plan: PlanCatalogEntry;
  currentPlan: BillingPlan;
  subscriptionPlan: BillingPlan;
  cancellationPending: boolean;
  checkoutAvailable: boolean;
  checkoutPending: boolean;
  managePending: boolean;
  manageLabelKey: TranslationKey;
  showYearly: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onToggleYearly: () => void;
  onManagePlan?: () => void;
  onSelectPlan: (plan: PaidBillingPlan) => void;
}) {
  const { t, locale } = useI18n();
  const current = plan.id === currentPlan;
  const isUpgrade = isPlanUpgrade(currentPlan, plan.id);
  const nativeProduct =
    plan.id === "free"
      ? undefined
      : nativeProducts?.[
          revenueCatPackageForPlan(plan.id, showYearly ? "yearly" : "monthly")
        ];
  const nativePaidPlan = nativeCheckout && plan.id !== "free";
  const nativeUnavailable = nativePaidPlan && !nativeProduct;
  const { data: quotas } = usePlanQuotas();
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
  const featureLabel = (key: TranslationKey): string =>
    formatPlanCardFeature(
      key,
      t(key),
      quotas,
      plan.id,
      formatters,
      t("billing.unlimited"),
    );
  const priceKey =
    showYearly && plan.priceYearlyKey ? plan.priceYearlyKey : plan.priceKey;
  const billingKey =
    showYearly && plan.billingYearlyKey
      ? plan.billingYearlyKey
      : plan.billingKey;
  const canSubscribe = subscriptionPlan === "free" && plan.id !== "free";
  const canManageCurrentPaidPlan =
    subscriptionPlan === plan.id && plan.id !== "free";
  const canSwitchPaidPlan =
    subscriptionPlan !== "free" &&
    plan.id !== "free" &&
    plan.id !== subscriptionPlan;
  const managedExternally =
    manageLabelKey === "billing.manageInWeb" ||
    manageLabelKey === "billing.manageInOriginalStore";
  const actionLabelKey = actionLabelFor(currentPlan, plan.id);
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
            {current && cancellationPending ? (
              <View className="rounded-full border border-border px-2 py-1">
                <Text className="text-muted-foreground text-sm font-normal">
                  {t("billing.cancellationScheduled")}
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
            {nativePaidPlan
              ? (nativeProduct?.priceString ??
                t("billing.nativeSubscription.priceUnavailable"))
              : t(priceKey)}
            {plan.id !== "free" && !nativePaidPlan ? (
              <Text className="text-muted-foreground text-sm font-normal">
                {t("landing.plans.perMonthSuffix")} {t(billingKey)}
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
        {nativePaidPlan && nativeProduct ? (
          <Text className="text-muted-foreground text-sm mt-2 leading-5">
            {t(
              showYearly
                ? "billing.nativeSubscription.yearlyTerms"
                : "billing.nativeSubscription.monthlyTerms",
            ).replace("{price}", nativeProduct.priceString)}
          </Text>
        ) : null}
        {plan.id === "free" ? (
          <Text className="text-muted-foreground text-sm mt-2">
            {t(billingKey)}
          </Text>
        ) : null}
      </View>
      {!collapsed ? (
        <>
          {canManageCurrentPaidPlan ? (
            <View className="mt-5">
              <ActionButton
                label={
                  managePending
                    ? t("billing.redirecting")
                    : managedExternally
                      ? t(manageLabelKey)
                      : t(
                          cancellationPending
                            ? "billing.resumeSubscription"
                            : onManagePlan
                              ? "billing.cancelSubscription"
                              : manageLabelKey,
                        )
                }
                variant={
                  cancellationPending && !managedExternally
                    ? "primary"
                    : "outline"
                }
                disabled={managePending || !onManagePlan}
                onPress={() => onManagePlan?.()}
              />
            </View>
          ) : canSwitchPaidPlan ? (
            <View className="mt-5">
              <ActionButton
                label={
                  checkoutPending
                    ? t("billing.redirecting")
                    : t(managedExternally ? manageLabelKey : actionLabelKey)
                }
                variant={
                  !managedExternally && isUpgrade ? "primary" : "outline"
                }
                disabled={
                  checkoutPending ||
                  (!checkoutAvailable && !onManagePlan) ||
                  nativeUnavailable
                }
                onPress={() => {
                  if (plan.id === "free") return;
                  if (checkoutAvailable) {
                    onSelectPlan(plan.id);
                    return;
                  }
                  onManagePlan?.();
                }}
              />
              {!checkoutAvailable && !onManagePlan ? (
                <Text className="text-muted-foreground text-xs mt-3">
                  {t("billing.checkoutUnavailable")}
                </Text>
              ) : null}
            </View>
          ) : canSubscribe ? (
            <View className="mt-5">
              <ActionButton
                label={
                  checkoutPending ? t("billing.redirecting") : t(actionLabelKey)
                }
                variant={isUpgrade ? "primary" : "outline"}
                disabled={
                  !checkoutAvailable || checkoutPending || nativeUnavailable
                }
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
          <View className="mt-5 gap-3">
            {(plan.inheritsKey
              ? [plan.inheritsKey, ...plan.featureKeys]
              : plan.featureKeys
            ).map((key) => (
              <FeatureBadgeRow key={key} label={featureLabel(key)} />
            ))}
          </View>
        </>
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
          <Text className="text-foreground text-base font-semibold">
            {title}
          </Text>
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
  className,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: "primary" | "outline" | "ghost";
  className?: string;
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
      className={`min-h-11 items-center justify-center rounded-xl border px-4 py-3 active:opacity-80 ${buttonClassName} ${className ?? ""} ${
        disabled ? "opacity-45" : ""
      }`}
    >
      <Text className={`text-sm font-semibold ${textClassName}`}>{label}</Text>
    </Pressable>
  );
}

function usePlanQuotas() {
  const api = useSpaceApi();
  return useQuery({
    queryKey: ["billing-plans"],
    queryFn: () => api.get<PlanQuotasResponse>("/billing/plans"),
    staleTime: 60_000,
  });
}

function useStartBillingCheckout() {
  const api = useSpaceApi();
  return useMutation({
    mutationFn: async (input: BillingCheckoutRequest) => {
      const response = await api.post("/billing/checkout", input);
      return BillingRedirectResponseSchema.parse(response);
    },
  });
}

function useOpenBillingPortal() {
  const api = useSpaceApi();
  return useMutation({
    mutationFn: async () => {
      const response = await api.post("/billing/portal");
      return BillingRedirectResponseSchema.parse(response);
    },
  });
}

function useRevenueCatBillingConfig() {
  const api = useSpaceApi();
  const { space } = useSpaceSnapshot();
  return useQuery({
    queryKey: ["billing-revenuecat-config"],
    enabled: isNativeRevenueCatPlatform() && space?.kind !== "organization",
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
  const api = useSpaceApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await api.post("/billing/revenuecat/sync");
      return RevenueCatBillingSyncResponseSchema.parse(response);
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["billing-usage"] }),
  });
}

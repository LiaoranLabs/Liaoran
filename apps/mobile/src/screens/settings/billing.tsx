import {
  activeBillingSubscription,
  BILLING_INTERVAL_LABEL_KEYS,
  BillingIntervalSchema,
  billingPurchaseChannel,
  BillingRedirectResponseSchema,
  canChangePlan,
  createBillingFormatters,
  formatPlanCardFeature,
  organizationPlanQuotas,
  PLAN_CATALOG,
  planCardFeatureKeys,
  resolveManageAction,
  resolvePlanAction,
  RevenueCatBillingConfigResponseSchema,
  subscriptionFacts,
  subscriptionNoticeKey,
  type BillingCheckoutRequest,
  type BillingInterval,
  type BillingPlan,
  type BillingPortalRequest,
  type BillingUsageResponse,
  type PaidBillingPlan,
  type PlanAction,
  type PlanActionContext,
  type PlanCatalogEntry,
  type PlanQuotasResponse,
  type RevenueCatBillingConfigResponse,
  type SubscriptionFact,
  type TranslationKey,
} from "@liaoran/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
} from "lucide-react-native";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Platform,
  Pressable,
  RefreshControl,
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
import { showAlert } from "../../lib/alerts";
import { useI18n } from "../../lib/i18n";
import { useSettingsNavigation } from "../../lib/settings-navigation";
import {
  useBillingUsage,
  useKeepBillingPlan,
  useSyncBilling,
} from "../../lib/use-billing";
import { cn } from "../../lib/utils";
import {
  LegacyAppStoreSubscriptionError,
  type RevenueCatPackageIdentifier,
  isRevenueCatConfiguredForCurrentPlatform,
  presentRevenueCatCustomerCenter,
  purchaseRevenueCatPackage,
  revenueCatPackageForPlan,
  loadRevenueCatProducts,
  restoreRevenueCatPurchases,
  storeSubscriptionInterval,
  type NativeSubscriptionProduct,
} from "../../lib/revenuecat";
import { LegalLinks } from "../../components/legal-links";

const PLAN_LABELS: Record<BillingPlan, string> = {
  free: "Free",
  pro: "Pro",
  max: "Max",
};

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
  const platform =
    Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web";
  const channel = billingPurchaseChannel({ platform, organization, canManage });
  const nativeStore = channel === "store";
  const { t, locale } = useI18n();
  const checkout = useStartBillingCheckout();
  const portal = useOpenBillingPortal();
  const stripeSync = useSyncBilling("stripe");
  const keepPlan = useKeepPlan();
  const revenueCatConfig = useRevenueCatBillingConfig(nativeStore);
  const storeAvailable = isRevenueCatConfiguredForCurrentPlatform(
    revenueCatConfig.data,
  );
  const nativeProducts = useQuery({
    queryKey: ["billing-store-products", revenueCatConfig.data?.appUserId],
    enabled: nativeStore && storeAvailable,
    queryFn: () => loadRevenueCatProducts(revenueCatConfig.data!),
    staleTime: 60_000,
  });
  const revenueCatSync = useSyncBilling("revenuecat");
  const summary = activeBillingSubscription(usage.billing.subscription);
  const subscription = summary && {
    ...summary,
    interval:
      summary.interval ??
      storeSubscriptionInterval(nativeProducts.data, summary),
  };
  const [nativeActionPending, setNativeActionPending] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);
  const [chosenCycle, setCycle] = useState<BillingInterval | null>(null);
  const cycle = chosenCycle ?? subscription?.interval ?? "yearly";
  const actionContext: PlanActionContext = {
    platform,
    organization,
    canManage,
    storeAvailable,
    usage: { ...usage, billing: { ...usage.billing, subscription } },
  };
  const changePlan = canChangePlan(actionContext);
  const manage = resolveManageAction(actionContext);
  const noticeKey = subscriptionNoticeKey(actionContext);

  useEffect(() => {
    if (consumeBillingPlans()) setPlansOpen(true);
  }, []);
  const nativeBusy = nativeActionPending || revenueCatSync.isPending;
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);

  async function openStripe(
    start: () => Promise<{ url: string }>,
    failedTitle: string,
  ) {
    try {
      const { url } = await start();
      const returned = AppState.addEventListener("change", (state) => {
        if (state !== "active") return;
        returned.remove();
        stripeSync.mutate();
      });
      await WebBrowser.openBrowserAsync(url);
    } catch (error) {
      showAlert(
        failedTitle,
        error instanceof Error ? error.message : undefined,
      );
    }
  }

  async function runNativeAction(input: {
    failedTitle?: string;
    run?: (
      config: RevenueCatBillingConfigResponse,
    ) => Promise<{ purchased: boolean; pending?: boolean } | void>;
    onSynced?: () => void;
  } = {}) {
    if (!nativeStore || nativeBusy) return;
    const config = revenueCatConfig.data;
    if (!config || !isRevenueCatConfiguredForCurrentPlatform(config)) {
      showAlert(t("billing.nativeSubscription.unavailable"));
      return;
    }
    const syncFailedTitle = t("billing.nativeSubscription.syncFailed");
    let failedTitle = input.failedTitle ?? syncFailedTitle;
    setNativeActionPending(true);
    try {
      const result = await input.run?.(config);
      if (result?.pending) {
        showAlert(
          t("billing.nativeSubscription.purchasePending"),
          t("billing.nativeSubscription.purchasePendingNotice"),
        );
      }
      if (result?.purchased === false) return;
      failedTitle = syncFailedTitle;
      await revenueCatSync.mutateAsync();
      input.onSynced?.();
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
      showAlert(
        failedTitle,
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      setNativeActionPending(false);
    }
  }

  const openNativeCustomerCenter = () =>
    runNativeAction({
      failedTitle: t("billing.nativeSubscription.customerCenterFailed"),
      run: presentRevenueCatCustomerCenter,
    });

  const openPortal = (request?: BillingPortalRequest) =>
    void openStripe(
      () => portal.mutateAsync(request),
      t("billing.portalFailed"),
    );

  const runPlanAction = (plan: PaidBillingPlan, action: PlanAction) => {
    switch (action.kind) {
      case "checkout":
        void openStripe(
          () => checkout.mutateAsync({ plan, interval: cycle }),
          t("billing.checkoutFailed"),
        );
        break;
      case "portalUpdate":
        openPortal({ flow: "update", plan, interval: cycle });
        break;
      case "purchase":
        void runNativeAction({
          failedTitle: t("billing.nativeSubscription.purchaseFailed"),
          run: (config) =>
            purchaseRevenueCatPackage(
              config,
              revenueCatPackageForPlan(plan, cycle),
              subscription?.providerProductId ?? null,
              action.replacementMode,
            ),
          onSynced: () => {
            if (action.atRenewal) {
              showAlert(
                t(action.labelKey),
                t("billing.nativeSubscription.changeAtRenewal"),
              );
            }
          },
        });
        break;
      case "none":
        if (action.noticeKey) {
          showAlert(t(action.labelKey), t(action.noticeKey));
        }
        break;
    }
  };

  const runManageAction = (action: PlanAction) => {
    if (action.kind === "customerCenter") void openNativeCustomerCenter();
    else if (action.kind === "portalCancel") openPortal({ flow: "cancel" });
    else if (action.kind === "keepPlan") keepPlan.run();
    else openPortal();
  };
  const busy =
    checkout.isPending || portal.isPending || keepPlan.pending || nativeBusy;
  const manageButton = manage ? (
    <ActionButton
      label={t(manage.labelKey)}
      disabled={busy || manage.disabled}
      variant={
        manage.primary
          ? "primary"
          : manage.kind === "portalCancel"
            ? "ghost"
            : "outline"
      }
      onPress={() => runManageAction(manage)}
    />
  ) : null;

  return (
    <ScrollView
      className="flex-1"
      refreshControl={
        nativeStore && storeAvailable ? (
          <RefreshControl
            refreshing={revenueCatSync.isPending}
            onRefresh={() => void runNativeAction()}
          />
        ) : undefined
      }
    >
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
          cancelling={subscription?.cancelAtPeriodEnd === true}
          facts={subscriptionFacts(subscription, t, formatters)}
          notice={noticeKey ? t(noticeKey) : null}
        >
          {manage?.primary ? manageButton : null}
          {changePlan ? (
            <ActionButton
              label={t(
                subscription ? "billing.changePlan" : "billing.upgradePlan",
              )}
              variant={manage?.primary ? "outline" : "primary"}
              onPress={() => setPlansOpen((open) => !open)}
            />
          ) : null}
          {channel === "stripe" && usage.billing.portalAvailable ? (
            <ActionButton
              label={t("billing.paymentAndInvoices")}
              disabled={portal.isPending}
              variant="outline"
              onPress={() => openPortal()}
            />
          ) : null}
          {manage?.primary ? null : manageButton}
        </PlanSummaryCard>

        {plansOpen && changePlan ? (
          <PlanCatalog
            nativeProducts={nativeProducts.data}
            nativeCheckout={nativeStore}
            actionContext={actionContext}
            pending={busy}
            interval={cycle}
            onIntervalChange={setCycle}
            onPlanAction={runPlanAction}
          />
        ) : null}

        <CreditsCard
          usage={usage}
          canTopup={channel === "stripe" && usage.billing.checkoutAvailable}
        />
        {nativeStore ? (
          <ActionButton
            label={t("billing.nativeSubscription.restore")}
            disabled={nativeBusy || !storeAvailable}
            variant="outline"
            onPress={() =>
              void runNativeAction({
                failedTitle: t("billing.nativeSubscription.restoreFailed"),
                run: restoreRevenueCatPurchases,
                onSynced: () =>
                  showAlert(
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
  cancelling,
  facts,
  notice,
  children,
}: {
  plan: BillingPlan;
  cancelling: boolean;
  facts: SubscriptionFact[];
  notice: string | null;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <View className="gap-3 rounded-xl border border-border bg-card p-4">
      <View className="gap-1">
        <Text className="text-muted-foreground text-xs font-medium">
          {t("billing.currentPlan")}
        </Text>
        <View className="flex-row flex-wrap items-center gap-2.5">
          <Text className="text-foreground text-2xl font-semibold">
            {PLAN_LABELS[plan]}
          </Text>
          {plan === "free" ? null : (
            <View
              className={cn(
                "rounded-full px-2 py-0.5",
                cancelling ? "bg-warning" : "bg-success",
              )}
            >
              <Text
                className={cn(
                  "text-xs font-medium",
                  cancelling
                    ? "text-warning-foreground"
                    : "text-success-foreground",
                )}
              >
                {t(
                  cancelling
                    ? "billing.cancellationScheduled"
                    : "billing.activeBadge",
                )}
              </Text>
            </View>
          )}
        </View>
        {plan === "free" ? (
          <Text className="text-muted-foreground text-sm">
            {t("billing.freePlanDescription")}
          </Text>
        ) : null}
      </View>
      {facts.length > 0 ? (
        <View>
          {facts.map((fact) => (
            <View
              key={fact.label}
              className="min-h-11 flex-row items-center justify-between gap-3 border-t border-border"
            >
              <Text className="text-muted-foreground text-sm">
                {fact.label}
              </Text>
              <Text className="text-foreground text-sm font-medium">
                {fact.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {notice ? (
        <Text className="text-muted-foreground text-sm">{notice}</Text>
      ) : null}
      <View className="gap-2">{children}</View>
    </View>
  );
}

function PlanCatalog({
  nativeProducts,
  nativeCheckout,
  actionContext,
  pending,
  interval,
  onIntervalChange,
  onPlanAction,
}: {
  nativeProducts?: Partial<
    Record<RevenueCatPackageIdentifier, NativeSubscriptionProduct>
  >;
  nativeCheckout: boolean;
  actionContext: PlanActionContext;
  pending: boolean;
  interval: BillingInterval;
  onIntervalChange: (interval: BillingInterval) => void;
  onPlanAction: (plan: PaidBillingPlan, action: PlanAction) => void;
}) {
  const { t } = useI18n();
  const currentPlan = actionContext.usage.entitlement.plan;
  const [collapsedPlans, setCollapsedPlans] = useState<
    Partial<Record<BillingPlan, boolean>>
  >({});
  const isPlanCollapsed = (plan: BillingPlan) =>
    collapsedPlans[plan] ?? plan === currentPlan;

  return (
    <View className="gap-3">
      <BillingCycleToggle interval={interval} onChange={onIntervalChange} />
      {PLAN_CATALOG.map((plan) => {
        const paidPlan = plan.id === "free" ? null : plan.id;
        const action = paidPlan
          ? resolvePlanAction(actionContext, paidPlan, interval)
          : null;
        return (
          <PlanCatalogCard
            nativeProducts={nativeProducts}
            nativeCheckout={nativeCheckout}
            key={plan.id}
            plan={plan}
            currentPlan={currentPlan}
            action={action}
            pending={pending}
            interval={interval}
            collapsed={isPlanCollapsed(plan.id)}
            onToggleCollapsed={() =>
              setCollapsedPlans((previous) => ({
                ...previous,
                [plan.id]: !(previous[plan.id] ?? plan.id === currentPlan),
              }))
            }
            onAction={
              paidPlan && action && action.kind !== "current"
                ? () => onPlanAction(paidPlan, action)
                : undefined
            }
          />
        );
      })}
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
  action,
  pending,
  interval,
  collapsed,
  onToggleCollapsed,
  onAction,
}: {
  nativeProducts?: Partial<
    Record<RevenueCatPackageIdentifier, NativeSubscriptionProduct>
  >;
  nativeCheckout: boolean;
  plan: PlanCatalogEntry;
  currentPlan: BillingPlan;
  action: PlanAction | null;
  pending: boolean;
  interval: BillingInterval;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onAction?: () => void;
}) {
  const { t, locale } = useI18n();
  const current = plan.id === currentPlan;
  const showYearly = interval === "yearly";
  const nativeProduct =
    plan.id === "free"
      ? undefined
      : nativeProducts?.[revenueCatPackageForPlan(plan.id, interval)];
  const nativePaidPlan = nativeCheckout && plan.id !== "free";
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
        <Text className="mt-3 text-foreground text-2xl font-semibold">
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
      {action && onAction ? (
        <View className="mt-5">
          <ActionButton
            label={pending ? t("billing.redirecting") : t(action.labelKey)}
            variant={action.primary ? "primary" : "outline"}
            disabled={
              pending ||
              action.disabled ||
              (action.kind === "purchase" && !nativeProduct)
            }
            onPress={onAction}
          />
          {action.disabled && action.noticeKey ? (
            <Text className="text-muted-foreground text-xs mt-3">
              {t(action.noticeKey)}
            </Text>
          ) : null}
        </View>
      ) : null}
      {!collapsed ? (
        <View className="mt-5 gap-3">
          {planCardFeatureKeys(plan, quotas).map((key) => (
            <FeatureBadgeRow key={key} label={featureLabel(key)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function BillingCycleToggle({
  interval,
  onChange,
}: {
  interval: BillingInterval;
  onChange: (interval: BillingInterval) => void;
}) {
  const { t } = useI18n();
  return (
    <View className="flex-row gap-1 rounded-xl bg-muted p-1">
      {BillingIntervalSchema.options.map((option) => (
        <Pressable
          key={option}
          onPress={() => onChange(option)}
          accessibilityRole="button"
          accessibilityState={{ selected: option === interval }}
          className={cn(
            "min-h-10 flex-1 items-center justify-center rounded-lg active:opacity-80",
            option === interval && "bg-background",
          )}
        >
          <Text
            className={cn(
              "text-sm font-medium",
              option === interval
                ? "text-foreground"
                : "text-muted-foreground",
            )}
          >
            {t(BILLING_INTERVAL_LABEL_KEYS[option])}
          </Text>
        </Pressable>
      ))}
    </View>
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
  const { space } = useSpaceSnapshot();
  return useQuery({
    queryKey: ["billing-plans"],
    queryFn: () => api.get<PlanQuotasResponse>("/billing/plans"),
    select:
      space?.kind === "organization" ? organizationPlanQuotas : undefined,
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
    mutationFn: async (request: BillingPortalRequest | void) => {
      const response = await api.post("/billing/portal", request);
      return BillingRedirectResponseSchema.parse(response);
    },
  });
}

function useKeepPlan() {
  const { t } = useI18n();
  const keep = useKeepBillingPlan();
  return {
    pending: keep.isPending,
    run: () =>
      keep.mutate(undefined, {
        onError: (error) =>
          showAlert(
            t("billing.keepPlanFailed"),
            error instanceof Error ? error.message : undefined,
          ),
      }),
  };
}

function useRevenueCatBillingConfig(enabled: boolean) {
  const api = useSpaceApi();
  return useQuery({
    queryKey: ["billing-revenuecat-config"],
    enabled,
    queryFn: async (): Promise<RevenueCatBillingConfigResponse> => {
      const response = await api.get<RevenueCatBillingConfigResponse>(
        "/billing/revenuecat/config",
      );
      return RevenueCatBillingConfigResponseSchema.parse(response);
    },
    staleTime: 60_000,
  });
}

import {
  type BillingInterval,
  type BillingSubscriptionSummary,
  type PaidBillingPlan,
  type PlayReplacementMode,
  type RevenueCatBillingConfigResponse,
} from "@liaoran/shared";
import { Platform } from "react-native";

type RevenueCatModule = typeof import("react-native-purchases");
type RevenueCatUIModule = typeof import("react-native-purchases-ui");
type RevenueCatOfferingPackage = {
  identifier: string;
  product: { identifier: string; subscriptionPeriod: string | null };
};
type RevenueCatOfferings = {
  current?: {
    availablePackages?: RevenueCatOfferingPackage[];
  } | null;
};

export const REVENUECAT_PACKAGE_OPTIONS = [
  {
    identifier: "liaoran_pro_monthly",
    plan: "pro",
    interval: "monthly",
    labelKey: "billing.nativeSubscription.proMonthly",
  },
  {
    identifier: "liaoran_pro_yearly",
    plan: "pro",
    interval: "yearly",
    labelKey: "billing.nativeSubscription.proYearly",
  },
  {
    identifier: "liaoran_max_monthly",
    plan: "max",
    interval: "monthly",
    labelKey: "billing.nativeSubscription.maxMonthly",
  },
  {
    identifier: "liaoran_max_yearly",
    plan: "max",
    interval: "yearly",
    labelKey: "billing.nativeSubscription.maxYearly",
  },
] as const satisfies ReadonlyArray<{
  identifier: string;
  plan: PaidBillingPlan;
  interval: BillingInterval;
  labelKey: string;
}>;

const LEGACY_APP_STORE_MAX_PRODUCTS = new Set([
  "liaoran_max_monthly",
  "liaoran_max_yearly",
]);

export class LegacyAppStoreSubscriptionError extends Error {
  constructor() {
    super("Manage the existing App Store subscription before starting a new one.");
    this.name = "LegacyAppStoreSubscriptionError";
  }
}

export type RevenueCatPackageIdentifier =
  (typeof REVENUECAT_PACKAGE_OPTIONS)[number]["identifier"];

export interface NativeSubscriptionProduct {
  packageIdentifier: RevenueCatPackageIdentifier;
  productIdentifier: string;
  priceString: string;
  interval: BillingInterval;
}

export async function loadRevenueCatProducts(
  config: RevenueCatBillingConfigResponse,
): Promise<
  Partial<Record<RevenueCatPackageIdentifier, NativeSubscriptionProduct>>
> {
  const Purchases = await configureRevenueCat(config);
  const offerings = await Purchases.getOfferings();
  const packagesById = new Map(
    offerings.current?.availablePackages.map((pkg) => [pkg.identifier, pkg]) ??
      [],
  );
  const result: Partial<
    Record<RevenueCatPackageIdentifier, NativeSubscriptionProduct>
  > = {};
  for (const option of REVENUECAT_PACKAGE_OPTIONS) {
    const pkg = packagesById.get(option.identifier);
    if (
      !pkg ||
      pkg.product.subscriptionPeriod !== subscriptionPeriodOf(option.interval)
    )
      continue;
    result[option.identifier] = {
      packageIdentifier: option.identifier,
      productIdentifier: pkg.product.identifier,
      priceString: pkg.product.priceString,
      interval: option.interval,
    };
  }
  return result;
}

export function storeSubscriptionInterval(
  products:
    | Partial<Record<RevenueCatPackageIdentifier, NativeSubscriptionProduct>>
    | undefined,
  subscription: Pick<
    BillingSubscriptionSummary,
    "provider" | "providerProductId"
  > | null,
): BillingInterval | null {
  if (subscription?.provider !== "revenuecat") return null;
  return (
    Object.values(products ?? {}).find(
      (product) => product.productIdentifier === subscription.providerProductId,
    )?.interval ?? null
  );
}

export async function restoreRevenueCatPurchases(
  config: RevenueCatBillingConfigResponse,
): Promise<void> {
  const Purchases = await configureRevenueCat(config);
  await Purchases.restorePurchases();
}

let modulePromise: Promise<RevenueCatModule> | null = null;
let uiModulePromise: Promise<RevenueCatUIModule> | null = null;
let configured: {
  apiKey: string;
  appUserId: string;
} | null = null;
let logHandlerInstalled = false;

export function revenueCatPackageForPlan(
  plan: PaidBillingPlan,
  interval: BillingInterval,
): RevenueCatPackageIdentifier {
  const option = REVENUECAT_PACKAGE_OPTIONS.find(
    (candidate) => candidate.plan === plan && candidate.interval === interval,
  );
  if (!option) {
    throw new Error(`Missing RevenueCat package for ${plan} ${interval}.`);
  }
  return option.identifier;
}

export function revenueCatPlatformApiKey(
  config: RevenueCatBillingConfigResponse,
): string | null {
  if (Platform.OS === "ios") return config.platformApiKeys.ios;
  if (Platform.OS === "android") return config.platformApiKeys.android;
  return null;
}

export function isRevenueCatConfiguredForCurrentPlatform(
  config: RevenueCatBillingConfigResponse | null | undefined,
): boolean {
  return Boolean(config?.available && revenueCatPlatformApiKey(config));
}

async function loadRevenueCat(): Promise<RevenueCatModule> {
  modulePromise ??= import("react-native-purchases");
  return modulePromise;
}

function installRevenueCatDevLogHandler(module: RevenueCatModule): void {
  if (logHandlerInstalled) return;

  module.default.setLogHandler((level, message) => {
    const formatted = `[RevenueCat] ${message}`;
    if (
      message.includes("Purchase was cancelled") ||
      message.includes("payment is pending")
    ) {
      console.info(formatted);
      return;
    }

    switch (level) {
      case module.LOG_LEVEL.DEBUG:
        console.debug(formatted);
        break;
      case module.LOG_LEVEL.INFO:
        console.info(formatted);
        break;
      case module.LOG_LEVEL.WARN:
        console.warn(formatted);
        break;
      case module.LOG_LEVEL.ERROR:
        console.error(formatted);
        break;
      default:
        console.log(formatted);
    }
  });
  logHandlerInstalled = true;
}

async function loadRevenueCatUI(): Promise<RevenueCatUIModule> {
  uiModulePromise ??= import("react-native-purchases-ui");
  return uiModulePromise;
}

async function configureRevenueCat(
  config: RevenueCatBillingConfigResponse,
): Promise<RevenueCatModule["default"]> {
  const apiKey = revenueCatPlatformApiKey(config);
  if (!isRevenueCatConfiguredForCurrentPlatform(config) || !apiKey) {
    throw new Error("RevenueCat is not configured for this platform.");
  }

  const module = await loadRevenueCat();
  const Purchases = module.default;
  if (__DEV__) {
    installRevenueCatDevLogHandler(module);
    await Purchases.setLogLevel(module.LOG_LEVEL.DEBUG).catch(() => undefined);
  }

  if (!configured || configured.apiKey !== apiKey) {
    Purchases.configure({ apiKey, appUserID: config.appUserId });
  } else if (configured.appUserId !== config.appUserId) {
    await Purchases.logIn(config.appUserId);
  }
  configured = { apiKey, appUserId: config.appUserId };

  return Purchases;
}

function isUserCancelledPurchase(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error != null &&
    "userCancelled" in error &&
    error.userCancelled === true
  );
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error != null &&
    "code" in error &&
    error.code === code
  );
}

function storeReason(error: unknown): string | null {
  return typeof error === "object" &&
    error != null &&
    "underlyingErrorMessage" in error &&
    typeof error.underlyingErrorMessage === "string" &&
    error.underlyingErrorMessage !== ""
    ? error.underlyingErrorMessage
    : null;
}

function subscriptionPeriodOf(interval: string | undefined): "P1Y" | "P1M" {
  return interval === "yearly" ? "P1Y" : "P1M";
}

function findOfferingPackage(
  offerings: RevenueCatOfferings,
  packageIdentifier: RevenueCatPackageIdentifier,
): RevenueCatOfferingPackage {
  const selected = offerings.current?.availablePackages?.find(
    (pkg) => pkg.identifier === packageIdentifier,
  );
  if (!selected) {
    throw new Error(
      `RevenueCat package "${packageIdentifier}" is not configured in the current offering.`,
    );
  }
  const option = REVENUECAT_PACKAGE_OPTIONS.find(
    (candidate) => candidate.identifier === packageIdentifier,
  );
  const expectedPeriod = subscriptionPeriodOf(option?.interval);
  if (selected.product.subscriptionPeriod !== expectedPeriod) {
    throw new Error(
      `RevenueCat package "${packageIdentifier}" must use a ${expectedPeriod} subscription.`,
    );
  }
  return selected;
}

function playSubscriptionId(productIdentifier: string): string {
  return productIdentifier.replace(/:.*/, "");
}

export async function purchaseRevenueCatPackage(
  config: RevenueCatBillingConfigResponse,
  packageIdentifier: RevenueCatPackageIdentifier,
  oldProductIdentifier: string | null = null,
  replacementMode: PlayReplacementMode = "WITHOUT_PRORATION",
): Promise<{ purchased: boolean; pending?: boolean }> {
  const Purchases = await configureRevenueCat(config);
  const appStore =
    Platform.OS === "ios" &&
    config.platformApiKeys.ios?.startsWith("appl_") === true;
  const [offerings, customerInfo] = await Promise.all([
    Purchases.getOfferings() as Promise<RevenueCatOfferings>,
    appStore
      ? Purchases.invalidateCustomerInfoCache().then(() =>
          Purchases.getCustomerInfo(),
        )
      : null,
  ]);
  const selectedPackage = findOfferingPackage(offerings, packageIdentifier);
  if (customerInfo) {
    if (LEGACY_APP_STORE_MAX_PRODUCTS.has(selectedPackage.product.identifier)) {
      throw new Error("This subscription is no longer available for new purchases.");
    }
    if (
      customerInfo.activeSubscriptions.some((productId) =>
        LEGACY_APP_STORE_MAX_PRODUCTS.has(productId),
      )
    ) {
      throw new LegacyAppStoreSubscriptionError();
    }
  }
  const productChangeInfo =
    Platform.OS === "android" && oldProductIdentifier
      ? {
          oldProductIdentifier: playSubscriptionId(oldProductIdentifier),
          replacementMode,
        }
      : null;

  try {
    await Purchases.purchasePackage(
      selectedPackage as Parameters<typeof Purchases.purchasePackage>[0],
      null,
      productChangeInfo,
    );
    return { purchased: true };
  } catch (error) {
    if (isUserCancelledPurchase(error)) {
      return { purchased: false };
    }
    const { PAYMENT_PENDING_ERROR, PURCHASE_INVALID_ERROR } =
      Purchases.PURCHASES_ERROR_CODE;
    if (hasErrorCode(error, PAYMENT_PENDING_ERROR)) {
      return { purchased: false, pending: true };
    }
    const reason = storeReason(error);
    if (reason && hasErrorCode(error, PURCHASE_INVALID_ERROR)) {
      throw new Error(reason, { cause: error });
    }
    throw error;
  }
}

export async function presentRevenueCatCustomerCenter(
  config: RevenueCatBillingConfigResponse,
): Promise<void> {
  await configureRevenueCat(config);
  const RevenueCatUI = (await loadRevenueCatUI()).default;
  await RevenueCatUI.presentCustomerCenter();
}

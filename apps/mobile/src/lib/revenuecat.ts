import {
  type BillingInterval,
  type PaidBillingPlan,
  type RevenueCatBillingConfigResponse,
} from "@liaoran/shared";
import { Platform } from "react-native";

type RevenueCatModule = typeof import("react-native-purchases");
type RevenueCatUIModule = typeof import("react-native-purchases-ui");
type RevenueCatOfferingPackage = { identifier: string };
type RevenueCatOfferings = {
  current?: {
    availablePackages?: RevenueCatOfferingPackage[];
  } | null;
};

// The single catalog of purchasable RevenueCat packages. Store-specific
// product IDs stay in the RevenueCat Offering configuration; code selects
// packages by stable RevenueCat package identifiers.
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

export type RevenueCatPackageIdentifier =
  (typeof REVENUECAT_PACKAGE_OPTIONS)[number]["identifier"];

let modulePromise: Promise<RevenueCatModule> | null = null;
let uiModulePromise: Promise<RevenueCatUIModule> | null = null;
let configured:
  | {
      apiKey: string;
      appUserId: string;
    }
  | null = null;
let logHandlerInstalled = false;

export function isNativeRevenueCatPlatform(): boolean {
  return Platform.OS === "ios" || Platform.OS === "android";
}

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
    if (message.includes("Purchase was cancelled")) {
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
  return selected;
}

export async function purchaseRevenueCatPackage(
  config: RevenueCatBillingConfigResponse,
  packageIdentifier: RevenueCatPackageIdentifier,
  oldProductIdentifier: string | null = null,
): Promise<{ purchased: boolean }> {
  const Purchases = await configureRevenueCat(config);
  const offerings = (await Purchases.getOfferings()) as RevenueCatOfferings;
  const selectedPackage = findOfferingPackage(offerings, packageIdentifier);
  const productChangeInfo =
    Platform.OS === "android" && oldProductIdentifier
      ? {
          oldProductIdentifier,
          replacementMode: "WITHOUT_PRORATION",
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
    throw error;
  }
}

export async function restoreRevenueCatPurchases(
  config: RevenueCatBillingConfigResponse,
): Promise<void> {
  const Purchases = await configureRevenueCat(config);
  await Purchases.restorePurchases();
}

export async function presentRevenueCatCustomerCenter(
  config: RevenueCatBillingConfigResponse,
): Promise<void> {
  await configureRevenueCat(config);
  const RevenueCatUI = (await loadRevenueCatUI()).default;
  await RevenueCatUI.presentCustomerCenter();
}

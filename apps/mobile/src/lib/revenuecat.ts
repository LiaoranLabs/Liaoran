import {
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

// The single catalog of purchasable packages: identifiers must match the
// RevenueCat dashboard, and each entry carries its own button label key
// so adding a package is a one-place change.
export const REVENUECAT_PACKAGE_OPTIONS = [
  {
    identifier: "liaoran_pro_monthly",
    plan: "pro",
    labelKey: "billing.nativeSubscription.proMonthly",
  },
  {
    identifier: "liaoran_pro_yearly",
    plan: "pro",
    labelKey: "billing.nativeSubscription.proYearly",
  },
  {
    identifier: "liaoran_max_monthly",
    plan: "max",
    labelKey: "billing.nativeSubscription.maxMonthly",
  },
  {
    identifier: "liaoran_max_yearly",
    plan: "max",
    labelKey: "billing.nativeSubscription.maxYearly",
  },
] as const satisfies ReadonlyArray<{
  identifier: string;
  plan: PaidBillingPlan;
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

export function isNativeRevenueCatPlatform(): boolean {
  return Platform.OS === "ios" || Platform.OS === "android";
}

function revenueCatPlatformApiKey(
  config: RevenueCatBillingConfigResponse,
): string | null {
  if (Platform.OS === "ios") return config.platformApiKeys.ios;
  if (Platform.OS === "android") return config.platformApiKeys.android;
  return null;
}

async function loadRevenueCat(): Promise<RevenueCatModule> {
  modulePromise ??= import("react-native-purchases");
  return modulePromise;
}

async function loadRevenueCatUI(): Promise<RevenueCatUIModule> {
  uiModulePromise ??= import("react-native-purchases-ui");
  return uiModulePromise;
}

async function configureRevenueCat(
  config: RevenueCatBillingConfigResponse,
): Promise<RevenueCatModule["default"]> {
  const apiKey = revenueCatPlatformApiKey(config);
  if (!config.available || !apiKey) {
    throw new Error("RevenueCat is not configured for this platform.");
  }

  const module = await loadRevenueCat();
  const Purchases = module.default;
  if (__DEV__) {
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
): Promise<{ purchased: boolean }> {
  const Purchases = await configureRevenueCat(config);
  const offerings = (await Purchases.getOfferings()) as RevenueCatOfferings;
  const selectedPackage = findOfferingPackage(offerings, packageIdentifier);

  try {
    await Purchases.purchasePackage(
      selectedPackage as Parameters<typeof Purchases.purchasePackage>[0],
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

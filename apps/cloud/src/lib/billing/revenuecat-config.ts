import {
  PaidBillingPlanSchema,
  type PaidBillingPlan,
  type RevenueCatBillingConfigResponse,
} from "@liaoran/shared";
import { z } from "zod";

import { timingSafeEqual } from "../timing-safe-equal";
import {
  BillingConfigError,
  envString,
  envValue,
  parseJsonConfig,
  requireEnvString,
} from "./config";

export interface RevenueCatPublicBillingConfig {
  iosPublicApiKey: string | null;
  androidPublicApiKey: string | null;
  entitlementIds: Partial<Record<PaidBillingPlan, string>>;
}

export interface RevenueCatServerBillingConfig {
  entitlementIds: RevenueCatPublicBillingConfig["entitlementIds"];
  secretApiKey: string;
  apiBaseUrl: string;
  v2SecretApiKey: string | null;
  debugLogging: boolean;
}

const EntitlementPlanMapSchema = z
  .record(z.string().trim().min(1), PaidBillingPlanSchema)
  .refine((value) => Object.values(value).includes("pro"), {
    message: "must include an entitlement mapped to pro",
  });

function entitlementIdsByPlan(
  entitlementPlanMap: Record<string, PaidBillingPlan>,
): Partial<Record<PaidBillingPlan, string>> {
  const entries = Object.entries(entitlementPlanMap);
  const pro = entries.find(([, plan]) => plan === "pro")?.[0];
  const max = entries.find(([, plan]) => plan === "max")?.[0];
  return { ...(pro ? { pro } : {}), ...(max ? { max } : {}) };
}

function devTestStoreApiKey(env: unknown): string | null {
  return envString(env, "IS_DEV") === "1"
    ? envString(env, "REVENUECAT_TEST_PUBLIC_API_KEY")
    : null;
}

export function readRevenueCatPublicBillingConfig(
  env: unknown,
): RevenueCatPublicBillingConfig {
  const entitlementPlanMap = parseJsonConfig(
    "REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON",
    envValue(env, "REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON"),
    EntitlementPlanMapSchema,
  );
  const testPublicApiKey = devTestStoreApiKey(env);

  return {
    iosPublicApiKey:
      envString(env, "REVENUECAT_IOS_PUBLIC_API_KEY") ?? testPublicApiKey,
    androidPublicApiKey:
      envString(env, "REVENUECAT_ANDROID_PUBLIC_API_KEY") ?? testPublicApiKey,
    entitlementIds: entitlementIdsByPlan(entitlementPlanMap),
  };
}

export function readRevenueCatServerBillingConfig(
  env: unknown,
): RevenueCatServerBillingConfig {
  const { entitlementIds } = readRevenueCatPublicBillingConfig(env);
  return {
    entitlementIds,
    secretApiKey: requireEnvString(env, "REVENUECAT_SECRET_API_KEY"),
    apiBaseUrl:
      envString(env, "REVENUECAT_API_BASE_URL") ??
      "https://api.revenuecat.com/v1",
    v2SecretApiKey: envString(env, "REVENUECAT_V2_SECRET_API_KEY"),
    debugLogging: envString(env, "REVENUECAT_DEBUG") === "1",
  };
}

export function resolveRevenueCatBillingConfigResponse(
  env: unknown,
  appUserId: string,
): RevenueCatBillingConfigResponse {
  try {
    const config = readRevenueCatPublicBillingConfig(env);
    return {
      available: Boolean(
        config.entitlementIds.pro &&
        (config.iosPublicApiKey || config.androidPublicApiKey),
      ),
      appUserId,
      platformApiKeys: {
        ios: config.iosPublicApiKey,
        android: config.androidPublicApiKey,
      },
    };
  } catch (error) {
    if (error instanceof BillingConfigError) {
      return {
        available: false,
        appUserId,
        platformApiKeys: { ios: null, android: null },
      };
    }
    throw error;
  }
}

export function verifyRevenueCatWebhookAuthorization(
  env: unknown,
  authorization: string | undefined,
): boolean {
  if (!authorization) return false;
  const expected = requireEnvString(env, "REVENUECAT_WEBHOOK_AUTHORIZATION");
  const encoder = new TextEncoder();
  return timingSafeEqual(
    encoder.encode(authorization),
    encoder.encode(expected),
  );
}

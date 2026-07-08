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

export interface RevenueCatServerBillingConfig
  extends RevenueCatPublicBillingConfig {
  secretApiKey: string;
  webhookAuthorization: string;
  apiBaseUrl: string;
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
  return {
    ...readRevenueCatPublicBillingConfig(env),
    secretApiKey: requireEnvString(env, "REVENUECAT_SECRET_API_KEY"),
    webhookAuthorization: requireEnvString(
      env,
      "REVENUECAT_WEBHOOK_AUTHORIZATION",
    ),
    apiBaseUrl:
      envString(env, "REVENUECAT_API_BASE_URL") ??
      "https://api.revenuecat.com/v1",
    debugLogging: envString(env, "REVENUECAT_DEBUG") === "1",
  };
}

// Resolves the response served to native clients, mapping a missing or
// invalid RevenueCat configuration to an explicit "unavailable" payload
// instead of an error.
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

export function verifyRevenueCatWebhookAuthorization(input: {
  actual: string | null | undefined;
  expected: string;
}): boolean {
  if (!input.actual) return false;
  const encoder = new TextEncoder();
  return timingSafeEqual(
    encoder.encode(input.actual),
    encoder.encode(input.expected),
  );
}

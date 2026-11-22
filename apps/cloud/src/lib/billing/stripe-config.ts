import { z } from "zod";
import {
  BillingIntervalSchema,
  PaidBillingPlanSchema,
  type BillingInterval,
  type PaidBillingPlan,
} from "@liaoran/shared";
import {
  envString,
  envValue,
  parseJsonConfig,
  requireEnvString,
} from "./config";

const StripePriceLookupKeysSchema = z.object({
  pro: z.object({
    monthly: z.string().min(1),
    yearly: z.string().min(1),
  }),
  max: z.object({
    monthly: z.string().min(1),
    yearly: z.string().min(1),
  }),
});

type StripePriceLookupKeys = Record<
  PaidBillingPlan,
  Record<BillingInterval, string>
>;

export interface StripeBillingConfig {
  secretKey: string;
  webhookSecret: string;
  priceLookupKeys: StripePriceLookupKeys;
  checkoutSuccessUrl: string;
  checkoutCancelUrl: string;
  creditsSuccessUrl: string;
  creditsCancelUrl: string;
  portalReturnUrl: string;
  apiBaseUrl: string;
}

export function stripeBillingEnvironment(secretKey: string): "live" | "test" {
  return /^(sk|rk)_live_/.test(secretKey) ? "live" : "test";
}

export function readStripeBillingConfig(env: unknown): StripeBillingConfig {
  const checkoutSuccessUrl = requireEnvString(env, "STRIPE_CHECKOUT_SUCCESS_URL");
  return {
    secretKey: requireEnvString(env, "STRIPE_SECRET_KEY"),
    webhookSecret: requireEnvString(env, "STRIPE_WEBHOOK_SECRET"),
    priceLookupKeys: parseJsonConfig(
      "STRIPE_PRICE_LOOKUP_KEYS_JSON",
      envValue(env, "STRIPE_PRICE_LOOKUP_KEYS_JSON"),
      StripePriceLookupKeysSchema,
    ),
    checkoutSuccessUrl,
    checkoutCancelUrl: requireEnvString(env, "STRIPE_CHECKOUT_CANCEL_URL"),
    creditsSuccessUrl:
      envString(env, "STRIPE_CREDITS_SUCCESS_URL") ??
      new URL("/settings/billing?topup=success", checkoutSuccessUrl).toString(),
    creditsCancelUrl:
      envString(env, "STRIPE_CREDITS_CANCEL_URL") ??
      new URL("/settings/billing?topup=cancelled", checkoutSuccessUrl).toString(),
    portalReturnUrl: requireEnvString(env, "STRIPE_PORTAL_RETURN_URL"),
    apiBaseUrl:
      envString(env, "STRIPE_API_BASE_URL") ?? "https://api.stripe.com",
  };
}

export function findStripeBillingConfig(
  env: unknown,
): StripeBillingConfig | null {
  try {
    return readStripeBillingConfig(env);
  } catch {
    return null;
  }
}

export function stripePriceForLookupKey(
  config: Pick<StripeBillingConfig, "priceLookupKeys">,
  lookupKey: string | null | undefined,
): { plan: PaidBillingPlan; interval: BillingInterval } | null {
  if (!lookupKey) return null;
  for (const plan of PaidBillingPlanSchema.options) {
    for (const interval of BillingIntervalSchema.options) {
      if (config.priceLookupKeys[plan][interval] === lookupKey) {
        return { plan, interval };
      }
    }
  }
  return null;
}

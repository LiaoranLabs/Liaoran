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
  portalReturnUrl: string;
  apiBaseUrl: string;
}

export function readStripeBillingConfig(env: unknown): StripeBillingConfig {
  return {
    secretKey: requireEnvString(env, "STRIPE_SECRET_KEY"),
    webhookSecret: requireEnvString(env, "STRIPE_WEBHOOK_SECRET"),
    priceLookupKeys: parseJsonConfig(
      "STRIPE_PRICE_LOOKUP_KEYS_JSON",
      envValue(env, "STRIPE_PRICE_LOOKUP_KEYS_JSON"),
      StripePriceLookupKeysSchema,
    ),
    checkoutSuccessUrl: requireEnvString(env, "STRIPE_CHECKOUT_SUCCESS_URL"),
    checkoutCancelUrl: requireEnvString(env, "STRIPE_CHECKOUT_CANCEL_URL"),
    portalReturnUrl: requireEnvString(env, "STRIPE_PORTAL_RETURN_URL"),
    apiBaseUrl:
      envString(env, "STRIPE_API_BASE_URL") ?? "https://api.stripe.com",
  };
}

export function hasStripeBillingConfig(env: unknown): boolean {
  try {
    readStripeBillingConfig(env);
    return true;
  } catch {
    return false;
  }
}

export function planForStripeLookupKey(
  config: Pick<StripeBillingConfig, "priceLookupKeys">,
  lookupKey: string | null | undefined,
): PaidBillingPlan | null {
  if (!lookupKey) return null;
  for (const plan of PaidBillingPlanSchema.options) {
    for (const interval of BillingIntervalSchema.options) {
      if (config.priceLookupKeys[plan][interval] === lookupKey) return plan;
    }
  }
  return null;
}

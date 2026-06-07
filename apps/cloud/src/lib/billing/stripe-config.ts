import { z } from "zod";
import {
  PaidBillingPlanSchema,
  type PaidBillingPlan,
} from "@liaoran/shared";
import { BillingConfigError } from "./config";

const StripePriceLookupKeysSchema = z.record(
  PaidBillingPlanSchema,
  z.string().min(1),
);

export interface StripeBillingConfig {
  secretKey: string;
  webhookSecret: string;
  priceLookupKeys: Record<PaidBillingPlan, string>;
  checkoutSuccessUrl: string;
  checkoutCancelUrl: string;
  portalReturnUrl: string;
  apiBaseUrl: string;
}

function envString(env: unknown, name: string): string | undefined {
  const value = (env as Record<string, unknown>)[name];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function requireEnvString(env: unknown, name: string): string {
  const value = envString(env, name);
  if (!value) {
    throw new BillingConfigError(`${name} is required for Stripe billing`);
  }
  return value;
}

function parsePriceLookupKeys(raw: string): Record<PaidBillingPlan, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new BillingConfigError(
      "STRIPE_PRICE_LOOKUP_KEYS_JSON contains invalid JSON",
      { cause: error },
    );
  }

  const result = StripePriceLookupKeysSchema.safeParse(parsed);
  if (!result.success) {
    throw new BillingConfigError(
      "STRIPE_PRICE_LOOKUP_KEYS_JSON must map pro/max to Stripe price lookup keys",
      { cause: result.error },
    );
  }
  return result.data;
}

export function readStripeBillingConfig(env: unknown): StripeBillingConfig {
  return {
    secretKey: requireEnvString(env, "STRIPE_SECRET_KEY"),
    webhookSecret: requireEnvString(env, "STRIPE_WEBHOOK_SECRET"),
    priceLookupKeys: parsePriceLookupKeys(
      requireEnvString(env, "STRIPE_PRICE_LOOKUP_KEYS_JSON"),
    ),
    checkoutSuccessUrl: requireEnvString(env, "STRIPE_CHECKOUT_SUCCESS_URL"),
    checkoutCancelUrl: requireEnvString(env, "STRIPE_CHECKOUT_CANCEL_URL"),
    portalReturnUrl: requireEnvString(env, "STRIPE_PORTAL_RETURN_URL"),
    apiBaseUrl: envString(env, "STRIPE_API_BASE_URL") ?? "https://api.stripe.com",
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
    if (config.priceLookupKeys[plan] === lookupKey) return plan;
  }
  return null;
}

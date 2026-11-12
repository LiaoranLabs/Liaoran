import { z } from "zod";
import type { AiProviderId } from "../types.ts";

const rate = z.number().finite().nonnegative();
const ratesSchema = z
  .object({
    input: rate,
    output: rate,
    cache_read: rate.optional(),
    cache_write: rate.optional(),
    reasoning: rate.optional(),
    input_audio: rate.optional(),
    output_audio: rate.optional(),
  })
  .strict();

export const modelPriceSchema = ratesSchema
  .extend({
    tiers: z
      .array(
        ratesSchema
          .extend({
            tier: z
              .object({
                type: z.literal("context"),
                size: z.number().int().nonnegative(),
              })
              .strict(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict()
  .refine((price) => {
    const sizes = price.tiers?.map(({ tier }) => tier.size) ?? [];
    return new Set(sizes).size === sizes.length;
  }, "Duplicate context pricing tiers");

export type ModelPrice = z.infer<typeof modelPriceSchema>;
export type PriceRates = z.infer<typeof ratesSchema>;
export const endpointPriceSchema = z.object({
  provider: z.string().min(1),
  tag: z.string().min(1),
  models: z.array(z.string().min(1)),
  rates: modelPriceSchema.optional(),
  reason: z.string().optional(),
  // Preserve pricing rules we cannot yet calculate, without losing their history.
  unsupportedPricing: z.record(z.string(), z.unknown()).optional(),
});
export const modelPricingSchema = z
  .object({ endpoints: z.array(endpointPriceSchema) })
  .strict();
export type ModelPricing = z.infer<typeof modelPricingSchema>;
export const sandboxRatesSchema = z.object({
  cpu: rate,
  memory: rate,
  disk: rate,
  durableObject: rate,
}).strict();
export type SandboxRates = z.infer<typeof sandboxRatesSchema>;
export const sandboxPricingSchema = z.object({
  kind: z.literal("sandbox"),
  rates: sandboxRatesSchema,
}).strict();
export const catalogPricingSchema = z.union([modelPricingSchema, sandboxPricingSchema]);
export type CatalogPricing = z.infer<typeof catalogPricingSchema>;
export type EndpointPrice = z.infer<typeof endpointPriceSchema>;
export type PricingSource = AiProviderId | "unknown";

export interface ResolvedModelPrice {
  price?: ModelPrice;
  version: string | null;
  source: PricingSource;
  actualProvider?: string;
  endpoint?: string;
  reason?: string;
}

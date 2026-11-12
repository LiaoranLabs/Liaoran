import type { z } from "zod";
import {
  modelPricingSchema,
  type CatalogPricing,
  type ModelPricing,
} from "./catalog.ts";
import type { ModelPriceUpdate, PricingTarget } from "./sync.ts";
import type { AiProviderId } from "../types.ts";

/** Shared by the Worker and the PostgreSQL administration CLI. */
export interface PricingStore {
  sql: {
    exec<Row extends Record<string, unknown> = Record<string, unknown>>(
      statement: string,
      ...params: unknown[]
    ): Promise<Row[]>;
  };
  transaction<T>(run: () => Promise<T>): Promise<T>;
}
export interface StoredPrice<P extends CatalogPricing = CatalogPricing>
  extends PricingTarget {
  id: string;
  pricing: P;
  source: AiProviderId;
  fetchedAt: string;
  createdAt: string;
}
export type StoredModelPrice = StoredPrice<ModelPricing>;

export async function readLatestPrice<P extends CatalogPricing>(
  store: PricingStore,
  target: PricingTarget & { source: AiProviderId },
  schema: z.ZodType<P>,
): Promise<StoredPrice<P> | undefined> {
  const [row] = await store.sql.exec<
    StoredPrice & Record<string, unknown>
  >(
    `SELECT id, provider, model, pricing, source, fetched_at AS "fetchedAt", created_at AS "createdAt"
     FROM ai_models WHERE provider = $1 AND model = $2
     ORDER BY created_at DESC NULLS LAST, id DESC NULLS LAST LIMIT 1`,
    target.provider,
    target.model,
  );
  // Old sources and obsolete formats stay in history, but cannot price new calls.
  if (!row || row.source !== target.source) return undefined;
  const pricing = schema.safeParse(row.pricing);
  return pricing.success ? { ...row, pricing: pricing.data } : undefined;
}
export async function savePrice<P extends CatalogPricing>(
  store: PricingStore,
  update: Omit<ModelPriceUpdate, "pricing"> & { pricing: P },
  schema: z.ZodType<P>,
  options: { refreshFetchedAt?: boolean } = {},
): Promise<{ row: StoredPrice<P>; inserted: boolean }> {
  const pricing = schema.parse(update.pricing);
  return store.transaction(async () => {
    await store.sql.exec(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      JSON.stringify(["ai-model", update.provider, update.model]),
    );
    // Compare only with the latest row. A -> B -> A must append a new A.
    const [row] = await store.sql.exec<
      StoredPrice<P> & Record<string, unknown>
    >(
      `INSERT INTO ai_models (provider, model, source, pricing, fetched_at)
       SELECT $1, $2, $3, $4::jsonb, $5
       WHERE NOT EXISTS (
         SELECT 1 FROM (
           SELECT source, pricing, fetched_at FROM ai_models WHERE provider = $1 AND model = $2
           ORDER BY created_at DESC NULLS LAST, id DESC NULLS LAST LIMIT 1
         ) latest WHERE (latest.source = $3 AND latest.pricing = $4::jsonb) OR latest.fetched_at > $5
       )
       RETURNING id, provider, model, source, pricing, fetched_at AS "fetchedAt", created_at AS "createdAt"`,
      update.provider,
      update.model,
      update.source,
      JSON.stringify(pricing),
      update.fetchedAt,
    );
    if (row) return { row, inserted: true };
    const latest = await readLatestPrice(store, update, schema);
    if (!latest) throw new Error("Missing model price after synchronization");
    if (options.refreshFetchedAt && latest.fetchedAt < update.fetchedAt) {
      await store.sql.exec(
        "UPDATE ai_models SET fetched_at = $2 WHERE id = $1",
        latest.id, update.fetchedAt,
      );
      latest.fetchedAt = update.fetchedAt;
    }
    return { row: latest, inserted: false };
  });
}

export function readLatestModelPrice(
  store: PricingStore,
  target: PricingTarget & { source: AiProviderId },
) {
  return readLatestPrice(store, target, modelPricingSchema);
}

export function saveModelPrice(store: PricingStore, update: ModelPriceUpdate) {
  return savePrice(store, update, modelPricingSchema);
}

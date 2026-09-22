import { modelPricingSchema, type ModelPricing } from "./catalog.ts";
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
export interface StoredModelPrice extends PricingTarget {
  id: string;
  pricing: ModelPricing;
  source: AiProviderId;
  fetchedAt: string;
  createdAt: string;
}
export async function readLatestModelPrice(
  store: PricingStore,
  target: PricingTarget & { source: AiProviderId },
): Promise<StoredModelPrice | undefined> {
  const [row] = await store.sql.exec<
    StoredModelPrice & Record<string, unknown>
  >(
    `SELECT id, provider, model, pricing, source, fetched_at AS "fetchedAt", created_at AS "createdAt"
     FROM ai_models WHERE provider = $1 AND model = $2
     ORDER BY created_at DESC NULLS LAST, id DESC NULLS LAST LIMIT 1`,
    target.provider,
    target.model,
  );
  // Old sources and obsolete formats stay in history, but cannot price new calls.
  if (!row || row.source !== target.source) return undefined;
  const pricing = modelPricingSchema.safeParse(row.pricing);
  return pricing.success ? { ...row, pricing: pricing.data } : undefined;
}
export async function saveModelPrice(
  store: PricingStore,
  update: ModelPriceUpdate,
): Promise<{ row: StoredModelPrice; inserted: boolean }> {
  const pricing = modelPricingSchema.parse(update.pricing);
  return store.transaction(async () => {
    await store.sql.exec(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      JSON.stringify(["ai-model", update.provider, update.model]),
    );
    // Compare only with the latest row. A -> B -> A must append a new A.
    const [row] = await store.sql.exec<
      StoredModelPrice & Record<string, unknown>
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
    const latest = await readLatestModelPrice(store, update);
    if (!latest) throw new Error("Missing model price after synchronization");
    return { row: latest, inserted: false };
  });
}

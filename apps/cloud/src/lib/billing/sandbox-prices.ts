import { PostgresStore } from "../../db/postgres";
import { sandboxPricingSchema } from "../ai-provider/pricing/catalog";
import { readLatestPrice } from "../ai-provider/pricing/repository";
import { log } from "../log";
import {
  SANDBOX_BASELINE_PRICE,
  SANDBOX_PRICE_TARGET,
  saveSandboxRates,
  type SandboxPriceSnapshot,
} from "./sandbox-pricing";

type PriceEnv = Pick<Env, "HYPERDRIVE">;

export async function resolveSandboxPrice(env: PriceEnv): Promise<SandboxPriceSnapshot> {
  let row = await readLatestPrice(
    new PostgresStore(env.HYPERDRIVE), SANDBOX_PRICE_TARGET, sandboxPricingSchema,
  );
  if (!row) {
    try {
      row = (await syncSandboxPrices(env)).row;
    } catch {
      return SANDBOX_BASELINE_PRICE;
    }
  }
  return { version: row.id, rates: row.pricing.rates };
}

export async function syncSandboxPrices(env: PriceEnv) {
  try {
    const result = await saveSandboxRates(new PostgresStore(env.HYPERDRIVE));
    log.info("sandbox-pricing", "Sandbox prices synchronized", {
      version: result.row.id, inserted: result.inserted,
    });
    return result;
  } catch (error) {
    log.error("sandbox-pricing", "Sandbox price synchronization failed; retaining previous rates", error);
    throw error;
  }
}

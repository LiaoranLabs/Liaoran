import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import pg from "pg";
import ts from "typescript";
import {
  saveModelPrice,
  type PricingStore,
} from "../src/lib/ai-provider/pricing/repository.ts";
import {
  fetchModelPriceUpdate,
  readPricingTargets,
} from "../src/lib/ai-provider/pricing/sync.ts";
import type { AiProviderEnvironment } from "../src/lib/ai-provider/types.ts";
import { SANDBOX_MODEL, saveSandboxRates } from "../src/lib/billing/sandbox-pricing.ts";
import { connectionStringFor } from "./lib/postgres-connection.mjs";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--help") {
    console.log(`Usage: pnpm --dir apps/cloud ai:pricing:sync [--local]

Fetch configured Cloudflare model prices and Sandbox resource prices into ai_models.
Cloudflare uses its official API and public model catalog.
OpenRouter uses reported usage.cost and needs no price synchronization.
Sandbox prices are synchronized even when only OpenRouter or no model is configured.
By default, DATABASE_URL must point to the target database.
--local uses the local database and loads provider configuration from .dev.vars.
Both modes validate the complete AI_PROVIDER configuration, including apiKey.
Hosted Cloudflare model prices use the account baseUrl and apiKey from that configuration.
Unchanged model prices do not write rows; Sandbox refreshes update fetched_at.
No deployment is needed.`);
    return;
  }
  if (args.some((arg) => arg !== "--local"))
    throw new Error("Usage: ai:pricing:sync [--local]");

  let pricingEnv: AiProviderEnvironment = process.env;
  if (args.includes("--local")) {
    const file = new URL("../wrangler.jsonc", import.meta.url);
    const config = ts.parseConfigFileTextToJson(
      fileURLToPath(file),
      await readFile(file, "utf8"),
    );
    if (config.error) throw new Error("Invalid wrangler.jsonc");
    const local = parseEnv(
      await readFile(new URL("../.dev.vars", import.meta.url), "utf8").catch(
        (error) => {
          if (error.code === "ENOENT") return "";
          throw error;
        },
      ),
    );
    pricingEnv = { ...config.config.vars, ...local, ...process.env };
  }
  const targets = pricingEnv.AI_PROVIDER?.trim() ? readPricingTargets(pricingEnv) : [];
  if (!targets.length)
    console.log(
      "No Cloudflare models configured; synchronizing Sandbox prices only.",
    );
  const client = new pg.Client({
    connectionString: await connectionStringFor(args.includes("--local")),
    connectionTimeoutMillis: 10_000,
  });
  try {
    await client.connect();
    const {
      rows: [database],
    } = await client.query<{ name: string; ready: boolean }>(
      `SELECT current_database() AS name,
         to_regclass('public.ai_models') IS NOT NULL AS ready`,
    );
    if (!database.ready)
      throw new Error(
        "ai_models is missing; run db:migrate for this database first",
      );
    console.log(`Database: ${database.name}`);
    const store: PricingStore = {
      sql: {
        async exec<Row extends Record<string, unknown>>(
          statement: string,
          ...params: unknown[]
        ): Promise<Row[]> {
          return (await client.query<Row>(statement, params)).rows;
        },
      },
      async transaction<T>(run: () => Promise<T>): Promise<T> {
        try {
          await client.query(`BEGIN;
            SET LOCAL ROLE liaoran_app;
            SET LOCAL search_path = public, pg_catalog;
            SET LOCAL statement_timeout = '20s';
            SET LOCAL idle_in_transaction_session_timeout = '25s'`);
          const result = await run();
          await client.query("COMMIT");
          return result;
        } catch (error) {
          await client.query("ROLLBACK").catch(() => undefined);
          throw error;
        }
      },
    };
    let failures = 0;
    for (const target of targets) {
      try {
        console.log(
          `Fetching prices for ${target.provider}/${target.model}...`,
        );
        const candidate = await fetchModelPriceUpdate(pricingEnv, target);
        const result = await saveModelPrice(store, candidate);
        console.log(
          `Source: ${result.row.source}; version: ${result.row.id}; ${result.inserted ? "inserted" : "unchanged"}`,
        );
      } catch (error) {
        failures++;
        console.error(
          `Price sync failed for ${target.provider}/${target.model}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    try {
      console.log(`Fetching prices for cloudflare/${SANDBOX_MODEL}...`);
      const result = await saveSandboxRates(store);
      console.log(
        `Source: ${result.row.source}; version: ${result.row.id}; ${result.inserted ? "inserted" : "unchanged"}`,
      );
    } catch (error) {
      failures++;
      console.error(`Sandbox price sync failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (failures) throw new Error(`${failures} price sources failed`);
  } finally {
    await client.end();
  }
}

try {
  await main();
} catch (error) {
  console.error(
    `Price sync failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}

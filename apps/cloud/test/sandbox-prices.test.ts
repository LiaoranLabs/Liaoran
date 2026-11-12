import { readFile } from "node:fs/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDatabase } from "../scripts/lib/postgres-test-database.mjs";
import { migratePostgres } from "../scripts/lib/postgres-migrations.mjs";
import { PostgresStore } from "../src/db/postgres";
import {
  fetchSandboxRates, parseSandboxRates, SANDBOX_BASELINE_PRICE, SANDBOX_PRICE_SOURCES,
} from "../src/lib/billing/sandbox-pricing";
import { readLatestModelPrice, saveModelPrice } from "../src/lib/ai-provider/pricing/repository";
import { resolveSandboxPrice, syncSandboxPrices } from "../src/lib/billing/sandbox-prices";

const containers = await readFile(new URL("fixtures/sandbox-pricing/containers.mdx", import.meta.url), "utf8");
const durableObjects = await readFile(new URL("fixtures/sandbox-pricing/durable-objects.mdx", import.meta.url), "utf8");
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let env: Pick<Env, "HYPERDRIVE">;
let store: PostgresStore;

beforeAll(async () => {
  database = await createTestDatabase();
  await migratePostgres({ connectionString: database.connectionString });
  env = { HYPERDRIVE: { connectionString: database.connectionString } as Hyperdrive };
  store = new PostgresStore(env.HYPERDRIVE);
});
afterAll(async () => { await database?.drop(); });
afterEach(() => { vi.unstubAllGlobals(); });

function source(cpu = "0.000020") {
  const fetch = vi.fn(async (url: string) => new Response(
    url === SANDBOX_PRICE_SOURCES.containers
      ? containers.replace("0.000020", cpu) : durableObjects,
  ));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const count = async () => (await store.sql.exec<{ count: number }>("SELECT count(*)::int AS count FROM ai_models WHERE provider = 'cloudflare' AND model = 'sandbox/basic'"))[0].count;

describe("Cloudflare Sandbox quote source", () => {
  it("reads resource prices from the official documentation fixtures with explicit units", () => {
    expect(parseSandboxRates(containers, durableObjects)).toEqual(SANDBOX_BASELINE_PRICE.rates);
    expect(parseSandboxRates(containers.replace("0.000020", "0.000030"), durableObjects.replace("$12.50/million", "$15.00/million")))
      .toMatchObject({ cpu: 0.00003, durableObject: 0.000015 });
  });

  it("rejects missing, duplicated and incompatible pricing instead of silently guessing", () => {
    expect(() => parseSandboxRates(containers.replace("vCPU-second", "vCPU-hour"), durableObjects)).toThrow();
    expect(() => parseSandboxRates(containers, durableObjects.replace("/million GB-s", "/thousand GB-s"))).toThrow();
    expect(() => parseSandboxRates(`${containers}\n${containers}`, durableObjects)).toThrow();
    expect(() => parseSandboxRates("<html>error</html>", durableObjects)).toThrow();
    expect(() => parseSandboxRates(containers.replace("0.000020", "-0.000020"), durableObjects)).toThrow();
  });

  it("fetches both official sources with bounded response sizes and timeouts", async () => {
    const fetch = source();
    expect((await fetchSandboxRates()).rates).toEqual(SANDBOX_BASELINE_PRICE.rates);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(Object.values(SANDBOX_PRICE_SOURCES));
    fetch.mockImplementation(async () => new Response("unavailable", { status: 503 }));
    await expect(fetchSandboxRates()).rejects.toThrow("HTTP 503");
    fetch.mockImplementation(async () => new Response("oversized", { headers: { "content-length": String(1024 * 1024) } }));
    await expect(fetchSandboxRates()).rejects.toThrow("size limit");
  });
});

describe("Sandbox quotation history", () => {
  it("keeps a single price table and preserves model pricing semantics and permissions", async () => {
    const [{ table }] = await store.sql.exec<{ table: string | null }>(
      "SELECT to_regclass('public.sandbox_prices')::text AS table",
    );
    expect(table).toBeNull();
    const target = { provider: "cloudflare", model: "test/token-model", source: "cloudflare" as const };
    const update = {
      ...target,
      pricing: { endpoints: [{ provider: "Cloudflare", tag: "cloudflare", models: [target.model], rates: { input: 2, output: 4 } }] },
      fetchedAt: new Date().toISOString(),
    };
    const first = await saveModelPrice(store, update);
    const before = await store.sql.exec("SELECT *, xmin::text AS revision FROM ai_models WHERE id = $1", first.row.id);
    expect((await saveModelPrice(store, { ...update, fetchedAt: new Date(Date.now() + 1000).toISOString() })).inserted).toBe(false);
    expect(await store.sql.exec("SELECT *, xmin::text AS revision FROM ai_models WHERE id = $1", first.row.id)).toEqual(before);
    expect(await readLatestModelPrice(store, target)).toMatchObject({ pricing: update.pricing });
    await expect(store.sql.exec("UPDATE ai_models SET pricing = '{}'::jsonb WHERE id = $1", first.row.id)).rejects.toThrow(/permission denied/);
  });

  it("keeps the baseline available if an empty catalog cannot be initialized", async () => {
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    expect(await resolveSandboxPrice(env)).toEqual(SANDBOX_BASELINE_PRICE);
    expect(await count()).toBe(0);
  });

  it("initializes an empty catalog on first lookup and reuses its saved quote", async () => {
    const fetch = source();
    const before = await count();
    const quote = await resolveSandboxPrice(env);
    expect(quote.rates).toEqual(SANDBOX_BASELINE_PRICE.rates);
    expect(quote.version).not.toBe(SANDBOX_BASELINE_PRICE.version);
    expect(await count()).toBe(before + 1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await resolveSandboxPrice(env)).toEqual(quote);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await syncSandboxPrices(env)).inserted).toBe(false);
    expect(await count()).toBe(before + 1);
    expect(await readLatestModelPrice(store, {
      provider: "cloudflare", model: "sandbox/basic", source: "cloudflare",
    })).toBeUndefined();
  });

  it("stores each change, including a return to an earlier price, and retains prior versions", async () => {
    const original = await resolveSandboxPrice(env);
    source("0.000030");
    const updated = await syncSandboxPrices(env);
    expect(updated.inserted).toBe(true);
    expect(await resolveSandboxPrice(env)).toEqual({ version: updated.row.id, rates: { ...original.rates, cpu: 0.00003 } });
    expect((await store.sql.exec<{ rates: unknown }>("SELECT pricing->'rates' AS rates FROM ai_models WHERE id = $1", original.version))[0].rates).toEqual(original.rates);
    source();
    const restored = await syncSandboxPrices(env);
    expect(restored.inserted).toBe(true);
    expect(restored.row.id).not.toBe(original.version);
    expect(restored.row.pricing).toEqual({ kind: "sandbox", rates: original.rates });
  });

  it("serializes concurrent refreshes and records a changed quote only once", async () => {
    source("0.000040");
    const before = await count();
    await Promise.all([syncSandboxPrices(env), syncSandboxPrices(env), syncSandboxPrices(env)]);
    expect(await count()).toBe(before + 1);
  });

  it("leaves the last valid quote intact on download or parse failure", async () => {
    const latest = await resolveSandboxPrice(env);
    const before = await count();
    source("broken");
    await expect(syncSandboxPrices(env)).rejects.toThrow();
    expect(await resolveSandboxPrice(env)).toEqual(latest);
    vi.stubGlobal("fetch", async () => { throw new Error("network unavailable"); });
    await expect(syncSandboxPrices(env)).rejects.toThrow("network unavailable");
    expect(await resolveSandboxPrice(env)).toEqual(latest);
    expect(await count()).toBe(before);
  });

  it("prevents a delayed older download from overwriting a newer quote", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const fetching = new Promise<void>((resolve) => { started = resolve; });
    let first = true;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url !== SANDBOX_PRICE_SOURCES.containers) return new Response(durableObjects);
      if (first) {
        first = false;
        started();
        await gate;
        return new Response(containers.replace("0.000020", "0.000050"));
      }
      return new Response(containers.replace("0.000020", "0.000060"));
    });
    const delayed = syncSandboxPrices(env);
    await fetching;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const newer = await syncSandboxPrices(env);
    release();
    const older = await delayed;
    expect(older.inserted).toBe(false);
    expect((await resolveSandboxPrice(env)).version).toBe(newer.row.id);
    expect((await resolveSandboxPrice(env)).rates.cpu).toBe(0.00006);
  });

  it("also rejects stale downloads when the newer successful refresh kept the same rates", async () => {
    const current = await resolveSandboxPrice(env);
    const before = await count();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const fetching = new Promise<void>((resolve) => { started = resolve; });
    let first = true;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url !== SANDBOX_PRICE_SOURCES.containers) return new Response(durableObjects);
      if (first) {
        first = false;
        started();
        await gate;
        return new Response(containers.replace("0.000020", "0.000070"));
      }
      return new Response(containers.replace("0.000020", String(current.rates.cpu)));
    });
    const delayed = syncSandboxPrices(env);
    await fetching;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await syncSandboxPrices(env)).inserted).toBe(false);
    release();
    expect((await delayed).inserted).toBe(false);
    expect(await resolveSandboxPrice(env)).toEqual(current);
    expect(await count()).toBe(before);
  });
});

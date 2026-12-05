import { readBoundedText } from "../ai-provider/http.ts";
import {
  sandboxPricingSchema,
  sandboxRatesSchema,
  type SandboxRates,
} from "../ai-provider/pricing/catalog.ts";
import { savePrice, type PricingStore } from "../ai-provider/pricing/repository.ts";

export const SANDBOX_INSTANCE = {
  type: "standard-2",
  vcpu: 1,
  memoryGib: 6,
  diskGb: 12,
} as const;
export const SANDBOX_MODEL = `sandbox/${SANDBOX_INSTANCE.type}`;
export const SANDBOX_PRICE_TARGET = {
  provider: "cloudflare",
  model: SANDBOX_MODEL,
  source: "cloudflare" as const,
};

export interface SandboxPriceSnapshot {
  version: string;
  rates: SandboxRates;
}

export const SANDBOX_BASELINE_PRICE: SandboxPriceSnapshot = {
  version: "containers-2026-11-12",
  rates: {
    cpu: 0.00002,
    memory: 0.0000025,
    disk: 0.00000007,
    durableObject: 0.0000125,
  },
};

const DOCS_ROOT = "https://raw.githubusercontent.com/cloudflare/cloudflare-docs/production/src/content/";
export const SANDBOX_PRICE_SOURCES = {
  containers: `${DOCS_ROOT}docs/containers/platform/pricing.mdx`,
  durableObjects: `${DOCS_ROOT}partials/durable-objects/durable-objects-pricing.mdx`,
};

function tableRow(document: string, label: string, columns: number): string[] {
  const rows = document.split("\n")
    .filter((line) => line.trim().startsWith("|"))
    .map((line) => line.trim().split("|").slice(1, -1).map((cell) => cell.trim()))
    .filter((cells) => cells[0]?.replace(/<sup>.*?<\/sup>|\*\*/g, "").trim() === label);
  if (rows.length !== 1 || rows[0].length !== columns)
    throw new Error(`Unrecognized Sandbox pricing row: ${label}`);
  return rows[0];
}

function price(cell: string, pattern: RegExp): number {
  const matches = [...cell.matchAll(pattern)];
  if (matches.length !== 1) throw new Error("Unrecognized Sandbox price or unit");
  return Number(matches[0][1]);
}

export function parseSandboxRates(containers: string, durableObjects: string): SandboxRates {
  const [, memory, cpu, disk] = tableRow(containers, "Workers Paid", 4);
  const [, , duration] = tableRow(durableObjects, "Duration", 3);
  return sandboxRatesSchema.parse({
    memory: price(memory, /\+\s*\$([\d.]+)\s+per additional GiB-second\b/g),
    cpu: price(cpu, /\+\s*\$([\d.]+)\s+per additional vCPU-second\b/g),
    disk: price(disk, /\+\s*\$([\d.]+)\s+per additional GB-second\b/g),
    durableObject: price(duration, /\+\s*\$([\d.]+)\s*\/million GB-s\b/g) / 1_000_000,
  });
}

export async function fetchSandboxRates(): Promise<{ rates: SandboxRates; fetchedAt: string }> {
  const fetchedAt = new Date().toISOString();
  const [containers, durableObjects] = await Promise.all(
    [SANDBOX_PRICE_SOURCES.containers, SANDBOX_PRICE_SOURCES.durableObjects].map(
      async (url) => {
        const response = await fetch(url, {
          headers: { Accept: "text/plain" },
          signal: AbortSignal.timeout(20_000),
        });
        return readBoundedText(response, 512 * 1024);
      },
    ),
  );
  return { rates: parseSandboxRates(containers, durableObjects), fetchedAt };
}

export async function saveSandboxRates(store: PricingStore) {
  const { rates, fetchedAt } = await fetchSandboxRates();
  return savePrice(
    store,
    { ...SANDBOX_PRICE_TARGET, pricing: { kind: "sandbox", rates }, fetchedAt },
    sandboxPricingSchema,
    { refreshFetchedAt: true },
  );
}

import {
  PaidBillingPlanSchema,
  PLAN_RANK,
  type BillingInterval,
} from "@liaoran/shared";
import { errorMessage, log } from "../log";
import {
  readRevenueCatServerBillingConfig,
  type RevenueCatServerBillingConfig,
} from "./revenuecat-config";
import type { BillingSubscriptionPayment, ProductPlan } from "./subscriptions";

type EntitlementIds = RevenueCatServerBillingConfig["entitlementIds"];
type StoreProducts = ReadonlyMap<string, ProductPlan>;

interface CatalogEntitlement {
  lookup_key?: string | null;
  products?: {
    items?: Array<{
      store_identifier?: string | null;
      subscription?: { duration?: string | null } | null;
    }>;
  } | null;
}

interface CustomerSubscription {
  id?: string | null;
  environment?: string | null;
  store?: string | null;
  gives_access?: boolean | null;
  current_period_ends_at?: number | null;
  pending_changes?: {
    product?: { store_identifier?: string | null } | null;
  } | null;
}

interface Revenue {
  currency?: string | null;
  gross?: number | null;
}

interface SubscriptionTransaction {
  id?: string | null;
  product_store_identifier?: string | null;
  purchased_at?: number | null;
  expiration_date?: number | null;
  revenue_in_local_currency?: Revenue | null;
  revenue_in_usd?: Revenue | null;
}

const API_BASE_URL = "https://api.revenuecat.com/v2";
const CATALOG_TTL_MS = 600_000;
const RECENT_SUBSCRIPTIONS = 10;
const PLANS_BEST_FIRST = [...PaidBillingPlanSchema.options].sort(
  (a, b) => PLAN_RANK[b] - PLAN_RANK[a],
);
const INTERVALS: Record<string, BillingInterval> = {
  P1M: "monthly",
  P1Y: "yearly",
};
const projectPaths = new Map<string, string>();
const catalogs = new Map<
  string,
  { expiresAt: number; products: StoreProducts }
>();

async function list<T>(
  secretApiKey: string,
  path: string,
  fetcher: typeof fetch,
): Promise<T[]> {
  const response = await fetcher(`${API_BASE_URL}${path}`, {
    signal: AbortSignal.timeout(8_000),
    headers: { Authorization: `Bearer ${secretApiKey}` },
  });
  if (response.status === 404) return [];
  if (!response.ok) {
    throw new Error(
      `RevenueCat API v2 ${path.split("?")[0]} failed with HTTP ${response.status}`,
    );
  }
  return ((await response.json()) as { items?: T[] }).items ?? [];
}

async function readProjectPath(
  secretApiKey: string,
  fetcher: typeof fetch,
): Promise<string> {
  const known = projectPaths.get(secretApiKey);
  if (known) return known;
  const [project] = await list<{ id: string }>(
    secretApiKey,
    "/projects?limit=1",
    fetcher,
  );
  if (!project) throw new Error("RevenueCat API v2 key has no project");
  const path = `/projects/${encodeURIComponent(project.id)}`;
  projectPaths.set(secretApiKey, path);
  return path;
}

async function readStoreProducts(
  secretApiKey: string,
  entitlementIds: EntitlementIds,
  fetcher: typeof fetch,
): Promise<StoreProducts> {
  const cached = catalogs.get(secretApiKey);
  if (cached && cached.expiresAt > Date.now()) return cached.products;
  const entitlements = await list<CatalogEntitlement>(
    secretApiKey,
    `${await readProjectPath(secretApiKey, fetcher)}/entitlements?expand=items.product&limit=100`,
    fetcher,
  );
  const byLookupKey = new Map(
    entitlements.map((entitlement) => [entitlement.lookup_key, entitlement]),
  );
  const products = new Map<string, ProductPlan>();
  for (const plan of PLANS_BEST_FIRST) {
    const entitlement = byLookupKey.get(entitlementIds[plan]);
    for (const product of entitlement?.products?.items ?? []) {
      const id = product.store_identifier;
      const interval = INTERVALS[product.subscription?.duration ?? ""];
      if (id && interval && !products.has(id)) {
        products.set(id, { plan, interval });
      }
    }
  }
  catalogs.set(secretApiKey, {
    expiresAt: Date.now() + CATALOG_TTL_MS,
    products,
  });
  return products;
}

function toPayment(
  subscription: CustomerSubscription,
  transaction: SubscriptionTransaction,
): BillingSubscriptionPayment[] {
  const { id, product_store_identifier: productId } = transaction;
  const revenue =
    transaction.revenue_in_local_currency ?? transaction.revenue_in_usd;
  if (
    !id ||
    !productId ||
    !subscription.environment ||
    typeof transaction.purchased_at !== "number" ||
    typeof transaction.expiration_date !== "number"
  ) {
    return [];
  }
  return [
    {
      providerTransactionId: id,
      providerProductId: productId,
      periodStart: new Date(transaction.purchased_at),
      periodEnd: new Date(transaction.expiration_date),
      amount: revenue?.gross ?? null,
      currency: revenue?.currency ?? null,
      environment: subscription.environment,
      store: subscription.store ?? null,
      refundedAt: null,
    },
  ];
}

export async function fetchRevenueCatStoreState(input: {
  config: RevenueCatServerBillingConfig;
  appUserId: string;
  fetcher?: typeof fetch;
}): Promise<{
  pendingProducts: Array<{ environment: string; productId: string }>;
  payments: BillingSubscriptionPayment[];
} | null> {
  const secretApiKey = input.config.v2SecretApiKey;
  if (!secretApiKey) return null;
  const fetcher = input.fetcher ?? fetch;
  const project = await readProjectPath(secretApiKey, fetcher);
  const subscriptions = await list<CustomerSubscription>(
    secretApiKey,
    `${project}/customers/${encodeURIComponent(input.appUserId)}/subscriptions?limit=100`,
    fetcher,
  );
  const payments = await Promise.all(
    subscriptions
      .filter((subscription) => subscription.id)
      .sort(
        (a, b) =>
          (b.current_period_ends_at ?? Infinity) -
          (a.current_period_ends_at ?? Infinity),
      )
      .slice(0, RECENT_SUBSCRIPTIONS)
      .map(async (subscription) => {
        const transactions = await list<SubscriptionTransaction>(
          secretApiKey,
          `${project}/subscriptions/${encodeURIComponent(subscription.id ?? "")}/transactions?limit=100&sort=purchased_at&direction=desc`,
          fetcher,
        );
        return transactions.flatMap((transaction) =>
          toPayment(subscription, transaction),
        );
      }),
  );
  return {
    pendingProducts: subscriptions.flatMap((subscription) => {
      const productId = subscription.pending_changes?.product?.store_identifier;
      return subscription.gives_access && subscription.environment && productId
        ? [{ environment: subscription.environment, productId }]
        : [];
    }),
    payments: payments.flat(),
  };
}

export async function readPendingStoreProducts(
  env: unknown,
  rows: ReadonlyArray<{ provider: string; pendingProductId: string | null }>,
): Promise<StoreProducts | null> {
  if (
    !rows.some((row) => row.provider === "revenuecat" && row.pendingProductId)
  ) {
    return null;
  }
  try {
    const { v2SecretApiKey, entitlementIds } =
      readRevenueCatServerBillingConfig(env);
    return v2SecretApiKey
      ? await readStoreProducts(v2SecretApiKey, entitlementIds, fetch)
      : null;
  } catch (error) {
    log.warn("billing:revenuecat", "store product catalog lookup failed", {
      error: errorMessage(error),
    });
    return null;
  }
}

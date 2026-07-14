// Enumerate the true set of Durable Objects in a namespace via the official
// Cloudflare SDK. There is no in-Worker enumeration API — env.UserData only
// exposes idFromName/get — so listing "all DOs regardless of owner" requires
// the account-scoped management API. The SDK's list iterators paginate
// transparently (same pattern as ai-providers.ts).
import Cloudflare from "cloudflare";

export interface CfDurableObject {
  id: string;
  hasStoredData: boolean;
}

export class CfApiError extends Error {}

type CloudflareApiEnv = Pick<
  Env,
  "CLOUDFLARE_ACCOUNT_ID" | "CF_API_TOKEN"
>;

// Whether the account-scoped Cloudflare API can be used. False when its API
// token isn't configured, as in a default local-development environment.
export function hasCfApiCredentials(
  env: CloudflareApiEnv,
): boolean {
  return Boolean(
    env.CLOUDFLARE_ACCOUNT_ID?.trim() && env.CF_API_TOKEN?.trim(),
  );
}

function cfClient(env: CloudflareApiEnv): {
  cf: Cloudflare;
  accountId: string;
} {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = env.CF_API_TOKEN?.trim();
  if (!accountId || !apiToken) {
    throw new CfApiError(
      "CLOUDFLARE_ACCOUNT_ID / CF_API_TOKEN are not configured",
    );
  }
  return { cf: new Cloudflare({ apiToken }), accountId };
}

// Resolve the namespace id for a DO class (e.g. "UserData") from its class
// name — the objects endpoint is keyed by the opaque namespace id.
export async function resolveNamespaceId(
  env: CloudflareApiEnv,
  className: string,
): Promise<string> {
  const { cf, accountId } = cfClient(env);
  for await (const namespace of cf.durableObjects.namespaces.list({
    account_id: accountId,
  })) {
    if (namespace.class === className && namespace.id) return namespace.id;
  }
  throw new CfApiError(
    `Durable Object namespace for class ${className} not found`,
  );
}

export interface NamespaceObjectsPage {
  objects: CfDurableObject[];
  // Opaque cursor for the next page, or null when this is the last page.
  nextCursor: string | null;
}

// Fetch ONE page of objects in a namespace via the SDK, returning the next
// cursor so the caller can page through the whole namespace on demand
// instead of collecting everything (and hitting the subrequest cap) up front.
export async function listNamespaceObjectsPage(
  env: CloudflareApiEnv,
  namespaceId: string,
  options: { pageSize: number; cursor?: string },
): Promise<NamespaceObjectsPage> {
  const { cf, accountId } = cfClient(env);
  const page = await cf.durableObjects.namespaces.objects.list(namespaceId, {
    account_id: accountId,
    limit: options.pageSize,
    ...(options.cursor ? { cursor: options.cursor } : {}),
  });
  const objects: CfDurableObject[] = [];
  for (const object of page.getPaginatedItems()) {
    if (!object.id) continue;
    objects.push({ id: object.id, hasStoredData: object.hasStoredData ?? false });
  }
  return { objects, nextCursor: page.nextPageParams()?.cursor ?? null };
}

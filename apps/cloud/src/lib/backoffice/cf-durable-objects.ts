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

function cfClient(env: Pick<Env, "CF_ACCOUNT_ID" | "CF_API_TOKEN">): {
  cf: Cloudflare;
  accountId: string;
} {
  const accountId = env.CF_ACCOUNT_ID?.trim();
  const apiToken = env.CF_API_TOKEN?.trim();
  if (!accountId || !apiToken) {
    throw new CfApiError("CF_ACCOUNT_ID / CF_API_TOKEN are not configured");
  }
  return { cf: new Cloudflare({ apiToken }), accountId };
}

// Resolve the namespace id for a DO class (e.g. "UserData") from its class
// name — the objects endpoint is keyed by the opaque namespace id.
export async function resolveNamespaceId(
  env: Pick<Env, "CF_ACCOUNT_ID" | "CF_API_TOKEN">,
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

// List every object in a namespace via the SDK's auto-paginating iterator.
// `limit` caps the total collected so a huge namespace can't run unbounded.
export async function listNamespaceObjects(
  env: Pick<Env, "CF_ACCOUNT_ID" | "CF_API_TOKEN">,
  namespaceId: string,
  limit: number,
): Promise<{ objects: CfDurableObject[]; truncated: boolean }> {
  const { cf, accountId } = cfClient(env);
  const objects: CfDurableObject[] = [];
  for await (const object of cf.durableObjects.namespaces.objects.list(
    namespaceId,
    { account_id: accountId },
  )) {
    if (!object.id) continue;
    objects.push({ id: object.id, hasStoredData: object.hasStoredData ?? false });
    if (objects.length >= limit) return { objects, truncated: true };
  }
  return { objects, truncated: false };
}

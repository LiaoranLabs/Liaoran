import { formatUuidFromBytes } from "@liaoran/shared";

const STABLE_ENTITY_NAMESPACE = "liaoran:entity-sync:stable-id:1";

// Retryable workflows derive the business primary key from their durable
// source identity. No random operation/receipt identity participates.
export async function deriveStableEntityId(
  kind: string,
  ...sourceParts: readonly string[]
): Promise<string> {
  const input = JSON.stringify([STABLE_ENTITY_NAMESPACE, kind, ...sourceParts]);
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)),
  ).slice(0, 16);
  return formatUuidFromBytes(digest, 5);
}

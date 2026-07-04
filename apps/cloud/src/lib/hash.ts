/** 32-bit FNV-1a over a string — fast non-cryptographic fingerprint.
 * Used for SQL log fingerprints and the workspace skills catalog
 * fingerprint. (Content-addressed sync hashing stays SHA-256 in
 * packages/shared/src/sync/oplog.ts — different job.) */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

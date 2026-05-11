/**
 * Generate a v4 UUID. `crypto.randomUUID` is guaranteed available because
 * `lib/crypto-polyfill` runs at app entry and patches the global if the
 * browser is in a non-secure context (plain HTTP).
 */
export function randomUUID(): string {
  return globalThis.crypto.randomUUID();
}

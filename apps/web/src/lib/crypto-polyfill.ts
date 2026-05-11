/**
 * Installs `crypto.randomUUID` if missing. Side-effect import only.
 *
 * `crypto.randomUUID()` requires a secure context (HTTPS or localhost). On
 * plain HTTP it's undefined, which breaks TanStack DB internally (transaction
 * id generation) and any of our own code that calls it. `crypto.getRandomValues`
 * IS available in every browser context, so we fall back to that to assemble
 * a v4 UUID.
 *
 * Must be imported BEFORE any code that may call `crypto.randomUUID()` —
 * import it at the top of `main.tsx` before any TanStack DB / query-client
 * imports.
 */
if (
  typeof globalThis.crypto === "object" &&
  typeof globalThis.crypto.getRandomValues === "function" &&
  typeof globalThis.crypto.randomUUID !== "function"
) {
  Object.defineProperty(globalThis.crypto, "randomUUID", {
    value: (): `${string}-${string}-${string}-${string}-${string}` => {
      const bytes = new Uint8Array(16);
      globalThis.crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
    },
    writable: true,
    configurable: true,
  });
}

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
import { uuidFromRandomValues } from "@liaoran/shared/util/uuid";

if (
  typeof globalThis.crypto === "object" &&
  typeof globalThis.crypto.getRandomValues === "function" &&
  typeof globalThis.crypto.randomUUID !== "function"
) {
  Object.defineProperty(globalThis.crypto, "randomUUID", {
    value: () =>
      uuidFromRandomValues(globalThis.crypto.getRandomValues.bind(globalThis.crypto)),
    writable: true,
    configurable: true,
  });
}

/**
 * Generate a v4 UUID. Web supplies `globalThis.crypto.randomUUID`
 * (browsers in secure contexts; `lib/crypto-polyfill` patches HTTP).
 * React Native on Hermes 0.74+ also has it built-in. Older runtimes
 * can inject their own impl (e.g. expo-crypto's `randomUUID`) by
 * calling `setRandomUUIDImpl(fn)` once at app boot.
 */
type GlobalCrypto = typeof globalThis & {
  crypto: {
    randomUUID: () => string;
  };
};

let impl: () => string = () => (globalThis as GlobalCrypto).crypto.randomUUID();

export function randomUUID(): string {
  return impl();
}

/** Allow platforms to override the default `globalThis.crypto.randomUUID`. */
export function setRandomUUIDImpl(fn: () => string): void {
  impl = fn;
}

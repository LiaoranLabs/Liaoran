type GlobalCrypto = typeof globalThis & {
  crypto: {
    randomUUID: () => string;
  };
};

type GetRandomValues = (array: Uint8Array) => Uint8Array;

let impl: () => string = () => (globalThis as GlobalCrypto).crypto.randomUUID();

export function randomUUID(): string {
  return impl();
}

export function setRandomUUIDImpl(fn: () => string): void {
  impl = fn;
}

export function formatUuidFromBytes(
  bytes: Uint8Array,
  version: number,
): string {
  bytes[6] = (bytes[6]! & 0x0f) | (version << 4);
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function uuidFromRandomValues(getRandomValues: GetRandomValues): string {
  const bytes = new Uint8Array(16);
  getRandomValues(bytes);
  return formatUuidFromBytes(bytes, 4);
}

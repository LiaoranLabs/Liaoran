import { uuidFromRandomValues } from "./uuid.ts";

export type CryptoTypedArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array;

export type GetRandomValues = <T extends CryptoTypedArray>(array: T) => T;

type SubtleDigest = (
  algorithm: string | { name: string },
  data: BufferSource,
) => Promise<ArrayBuffer>;

type CryptoLike = {
  randomUUID?: () => string;
  getRandomValues?: GetRandomValues;
  subtle?: {
    digest?: SubtleDigest;
  };
};

export type CryptoPolyfillOptions = {
  getRandomValues?: GetRandomValues;
};

const SHA256_INITIAL = new Uint32Array([
  0x6a09e667,
  0xbb67ae85,
  0x3c6ef372,
  0xa54ff53a,
  0x510e527f,
  0x9b05688c,
  0x1f83d9ab,
  0x5be0cd19,
]);

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
  0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
  0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
  0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
  0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function installCryptoPolyfill(options: CryptoPolyfillOptions = {}) {
  const g = globalThis as { crypto?: CryptoLike };
  const existingCrypto = g.crypto;
  if (typeof g.crypto === "undefined") {
    g.crypto = {};
  }
  const cryptoApi = g.crypto;
  const getRandomValues =
    typeof existingCrypto?.getRandomValues === "function"
      ? existingCrypto.getRandomValues.bind(existingCrypto)
      : options.getRandomValues;

  if (typeof cryptoApi.getRandomValues !== "function" && getRandomValues) {
    cryptoApi.getRandomValues = getRandomValues;
  }

  if (typeof cryptoApi.randomUUID !== "function" && getRandomValues) {
    cryptoApi.randomUUID = () => uuidFromRandomValues(getRandomValues);
  }

  if (typeof cryptoApi.subtle?.digest !== "function") {
    const subtle = { ...cryptoApi.subtle, digest: digestWithFallback };
    try {
      Object.defineProperty(cryptoApi, "subtle", {
        value: subtle,
        writable: true,
        configurable: true,
      });
    } catch {
      cryptoApi.subtle = subtle;
    }
  }
}

export async function sha256Digest(data: BufferSource): Promise<ArrayBuffer> {
  const cryptoApi = (globalThis as { crypto?: CryptoLike }).crypto;
  if (typeof cryptoApi?.subtle?.digest === "function") {
    return cryptoApi.subtle.digest("SHA-256", data);
  }
  return sha256ArrayBuffer(toUint8Array(data));
}

async function digestWithFallback(
  algorithm: string | { name: string },
  data: BufferSource,
): Promise<ArrayBuffer> {
  const name = typeof algorithm === "string" ? algorithm : algorithm.name;
  if (name.toUpperCase() !== "SHA-256") {
    throw new Error(`Unsupported digest algorithm: ${name}`);
  }
  return sha256ArrayBuffer(toUint8Array(data));
}

function toUint8Array(data: BufferSource): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function rotateRight(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256ArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const bitLength = bytes.length * 8;
  const paddedLength = ((bytes.length + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const lengthOffset = paddedLength - 8;
  const high = Math.floor(bitLength / 0x100000000);
  const low = bitLength >>> 0;
  padded[lengthOffset] = (high >>> 24) & 0xff;
  padded[lengthOffset + 1] = (high >>> 16) & 0xff;
  padded[lengthOffset + 2] = (high >>> 8) & 0xff;
  padded[lengthOffset + 3] = high & 0xff;
  padded[lengthOffset + 4] = (low >>> 24) & 0xff;
  padded[lengthOffset + 5] = (low >>> 16) & 0xff;
  padded[lengthOffset + 6] = (low >>> 8) & 0xff;
  padded[lengthOffset + 7] = low & 0xff;

  const hash = new Uint32Array(SHA256_INITIAL);
  const words = new Uint32Array(64);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const cursor = offset + i * 4;
      words[i] =
        (padded[cursor] << 24) |
        (padded[cursor + 1] << 16) |
        (padded[cursor + 2] << 8) |
        padded[cursor + 3];
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        rotateRight(words[i - 15], 7) ^
        rotateRight(words[i - 15], 18) ^
        (words[i - 15] >>> 3);
      const s1 =
        rotateRight(words[i - 2], 17) ^
        rotateRight(words[i - 2], 19) ^
        (words[i - 2] >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }

    let a = hash[0];
    let b = hash[1];
    let c = hash[2];
    let d = hash[3];
    let e = hash[4];
    let f = hash[5];
    let g = hash[6];
    let h = hash[7];

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + words[i]) >>> 0;
      const s0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  const digest = new Uint8Array(32);
  for (let i = 0; i < hash.length; i += 1) {
    const word = hash[i];
    const cursor = i * 4;
    digest[cursor] = (word >>> 24) & 0xff;
    digest[cursor + 1] = (word >>> 16) & 0xff;
    digest[cursor + 2] = (word >>> 8) & 0xff;
    digest[cursor + 3] = word & 0xff;
  }
  return digest.buffer;
}

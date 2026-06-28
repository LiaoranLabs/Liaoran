import assert from "node:assert/strict";
import { test } from "node:test";
import {
  installCryptoPolyfill,
  sha256Digest,
} from "./crypto-polyfill.ts";

const originalCryptoDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "crypto",
);

function restoreCrypto() {
  if (originalCryptoDescriptor) {
    Object.defineProperty(globalThis, "crypto", originalCryptoDescriptor);
    return;
  }
  delete (globalThis as { crypto?: unknown }).crypto;
}

test("sha256Digest matches Web Crypto when subtle digest is unavailable", async () => {
  const payload = new TextEncoder().encode("liaoran-sha256-fallback");
  const expected = await globalThis.crypto.subtle.digest("SHA-256", payload);
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: {},
  });

  try {
    assert.deepEqual(
      new Uint8Array(await sha256Digest(payload)),
      new Uint8Array(expected),
    );
  } finally {
    restoreCrypto();
  }
});

test("installCryptoPolyfill patches randomUUID and SHA-256 digest fallbacks", async () => {
  const bytes = new TextEncoder().encode("polyfill");
  const expected = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: {},
  });

  try {
    installCryptoPolyfill({
      getRandomValues: (array) => {
        for (let index = 0; index < array.length; index += 1) {
          array[index] = index;
        }
        return array;
      },
    });

    assert.equal(
      globalThis.crypto.randomUUID(),
      "00010203-0405-4607-8809-0a0b0c0d0e0f",
    );
    assert.deepEqual(
      new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes)),
      new Uint8Array(expected),
    );
  } finally {
    restoreCrypto();
  }
});

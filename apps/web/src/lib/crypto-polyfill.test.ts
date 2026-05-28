import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const originalCrypto = globalThis.crypto;

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: originalCrypto,
  });
});

describe("crypto-polyfill", () => {
  it("installs randomUUID from getRandomValues when randomUUID is missing", async () => {
    const crypto = {
      getRandomValues: (array: Uint8Array) => {
        for (let index = 0; index < array.length; index += 1) {
          array[index] = index;
        }
        return array;
      },
    };
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: crypto,
    });

    await import("./crypto-polyfill");

    expect(globalThis.crypto.randomUUID()).toBe(
      "00010203-0405-4607-8809-0a0b0c0d0e0f",
    );
  });

  it("keeps an existing randomUUID implementation", async () => {
    const randomUUID = vi.fn(() => "native-id");
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: {
        getRandomValues: vi.fn(),
        randomUUID,
      },
    });

    await import("./crypto-polyfill");

    expect(globalThis.crypto.randomUUID()).toBe("native-id");
    expect(randomUUID).toHaveBeenCalledTimes(1);
  });
});

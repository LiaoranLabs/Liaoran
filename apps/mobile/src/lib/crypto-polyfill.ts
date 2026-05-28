// Hermes doesn't expose `globalThis.crypto`. TanStack DB needs
// randomUUID at collection construction; @cloudflare/ai-chat's nanoid
// needs getRandomValues on every inbound WS frame.
import { uuidFromRandomValues } from "@liaoran/shared/util/uuid";
import * as Crypto from "expo-crypto";

type TypedArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array;

const g = globalThis as {
  crypto?: {
    randomUUID?: () => string;
    getRandomValues?: <T extends TypedArray>(array: T) => T;
  };
};

const existingCrypto = g.crypto;
if (typeof g.crypto === "undefined") {
  g.crypto = {};
}

const getRandomValues =
  typeof existingCrypto?.getRandomValues === "function"
    ? existingCrypto.getRandomValues.bind(existingCrypto)
    : Crypto.getRandomValues;

if (typeof g.crypto.getRandomValues !== "function") {
  g.crypto.getRandomValues = getRandomValues;
}

if (typeof g.crypto.randomUUID !== "function") {
  // expo-crypto's web randomUUID delegates to globalThis.crypto.randomUUID,
  // so the fallback must only depend on getRandomValues.
  g.crypto.randomUUID = () => uuidFromRandomValues(getRandomValues);
}

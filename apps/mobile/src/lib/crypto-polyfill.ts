// Hermes doesn't expose `globalThis.crypto`. TanStack DB needs
// randomUUID at collection construction; @cloudflare/ai-chat's nanoid
// needs getRandomValues on every inbound WS frame.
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
if (typeof g.crypto === "undefined") {
  g.crypto = {};
}
if (typeof g.crypto.randomUUID !== "function") {
  g.crypto.randomUUID = () => Crypto.randomUUID();
}
if (typeof g.crypto.getRandomValues !== "function") {
  g.crypto.getRandomValues = <T extends TypedArray>(array: T): T =>
    Crypto.getRandomValues(array);
}

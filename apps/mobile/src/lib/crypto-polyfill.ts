// Hermes (RN's JS engine) doesn't expose `globalThis.crypto` by default.
// TanStack DB's createCollection() calls crypto.randomUUID() internally
// at construction time, so a collection module that fires at app boot
// (e.g. tasksCollection) throws "Property 'crypto' doesn't exist"
// before any of our code runs.
//
// This polyfill must be imported as the FIRST line of app/_layout.tsx
// — before any module that transitively touches a collection.
import * as Crypto from "expo-crypto";

const g = globalThis as { crypto?: { randomUUID?: () => string } };
if (typeof g.crypto === "undefined") {
  g.crypto = {};
}
if (typeof g.crypto.randomUUID !== "function") {
  g.crypto.randomUUID = () => Crypto.randomUUID();
}

import "@testing-library/jest-dom";

// TanStack DB's internal debugLog reads `localStorage.getItem("DEBUG")`
// inside the change-tracking proxy used by `collection.update(...)`. jsdom
// normally provides a working localStorage, but some run orders / worker
// configs leave it in a stubbed state where `getItem` is not a function.
// Install a no-op Storage shim if the global is missing or malformed.
if (
  typeof globalThis.localStorage === "undefined" ||
  typeof globalThis.localStorage.getItem !== "function"
) {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  } as Storage;
}

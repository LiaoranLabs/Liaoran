const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function runPolyfillWithExpoCrypto(expoCrypto, initialCrypto = {}) {
  const source = readFileSync(
    resolve(mobileRoot, "src/lib/crypto-polyfill.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    crypto: initialCrypto,
    require: (request) => {
      if (request === "expo-crypto") return expoCrypto;
      if (request === "@liaoran/shared/util/uuid") {
        return {
          uuidFromRandomValues: (getRandomValues) => {
            const bytes = new Uint8Array(16);
            getRandomValues(bytes);
            bytes[6] = (bytes[6] & 0x0f) | 0x40;
            bytes[8] = (bytes[8] & 0x3f) | 0x80;
            const hex = Array.from(bytes, (byte) =>
              byte.toString(16).padStart(2, "0"),
            ).join("");
            return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
          },
        };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, {
    filename: "crypto-polyfill.ts",
  });

  return sandbox.crypto;
}

test("polyfilled randomUUID does not recurse through expo-crypto on web", () => {
  let crypto;
  const expoCrypto = {
    randomUUID: () => crypto.randomUUID(),
    getRandomValues: (array) => {
      for (let i = 0; i < array.length; i += 1) array[i] = i;
      return array;
    },
  };

  crypto = runPolyfillWithExpoCrypto(expoCrypto);

  assert.equal(
    crypto.randomUUID(),
    "00010203-0405-4607-8809-0a0b0c0d0e0f",
  );
});

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadRevenueCat({
  platform = "ios",
  purchasesModule,
  purchasesUiModule = {},
} = {}) {
  const source = readFileSync(
    resolve(mobileRoot, "src/lib/revenuecat.ts"),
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
    __DEV__: true,
    require: (request) => {
      if (request === "react-native") return { Platform: { OS: platform } };
      if (request === "react-native-purchases") return purchasesModule;
      if (request === "react-native-purchases-ui") return purchasesUiModule;
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "revenuecat.ts" });
  return mod.exports;
}

function billingConfig() {
  return {
    available: true,
    appUserId: "user-1",
    platformApiKeys: { ios: "test_public_key", android: "test_public_key" },
  };
}

test("purchases a selected RevenueCat custom package from the current offering", async () => {
  const packageToBuy = { identifier: "liaoran_max_yearly" };
  const purchaseCalls = [];
  const revenueCat = loadRevenueCat({
    purchasesModule: {
      default: {
        setLogLevel: async () => {},
        configure: () => {},
        getOfferings: async () => ({
          current: {
            availablePackages: [
              { identifier: "liaoran_pro_monthly" },
              packageToBuy,
            ],
          },
        }),
        purchasePackage: async (...args) => {
          purchaseCalls.push(args);
          return { customerInfo: {} };
        },
      },
      LOG_LEVEL: { DEBUG: "debug" },
    },
  });

  const result = await revenueCat.purchaseRevenueCatPackage(
    billingConfig(),
    "liaoran_max_yearly",
  );

  assert.deepEqual(JSON.parse(JSON.stringify(result)), { purchased: true });
  assert.deepEqual(purchaseCalls, [[packageToBuy, null, null]]);
});

test("passes the current product id for Android RevenueCat plan changes", async () => {
  const packageToBuy = { identifier: "liaoran_max_monthly" };
  const purchaseCalls = [];
  const revenueCat = loadRevenueCat({
    platform: "android",
    purchasesModule: {
      default: {
        setLogLevel: async () => {},
        configure: () => {},
        getOfferings: async () => ({
          current: {
            availablePackages: [packageToBuy],
          },
        }),
        purchasePackage: async (...args) => {
          purchaseCalls.push(args);
          return { customerInfo: {} };
        },
      },
      LOG_LEVEL: { DEBUG: "debug" },
    },
  });

  const result = await revenueCat.purchaseRevenueCatPackage(
    billingConfig(),
    "liaoran_max_monthly",
    "liaoran_pro_monthly",
  );

  assert.deepEqual(JSON.parse(JSON.stringify(result)), { purchased: true });
  assert.deepEqual(JSON.parse(JSON.stringify(purchaseCalls)), [
    [
      packageToBuy,
      null,
      {
        oldProductIdentifier: "liaoran_pro_monthly",
        replacementMode: "WITHOUT_PRORATION",
      },
    ],
  ]);
});

test("does not sync when the user cancels a RevenueCat package purchase", async () => {
  const revenueCat = loadRevenueCat({
    purchasesModule: {
      default: {
        setLogLevel: async () => {},
        configure: () => {},
        getOfferings: async () => ({
          current: {
            availablePackages: [{ identifier: "liaoran_pro_monthly" }],
          },
        }),
        purchasePackage: async () => {
          const error = new Error("cancelled");
          error.userCancelled = true;
          throw error;
        },
      },
      LOG_LEVEL: { DEBUG: "debug" },
    },
  });

  const result = await revenueCat.purchaseRevenueCatPackage(
    billingConfig(),
    "liaoran_pro_monthly",
  );

  assert.deepEqual(JSON.parse(JSON.stringify(result)), { purchased: false });
});

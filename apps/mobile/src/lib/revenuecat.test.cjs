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
      // Match the SDKs' transpiled ES-module exports. TypeScript 6 enables
      // interop by default; an unmarked mock would be wrapped in default again.
      if (request === "react-native-purchases") {
        return { ...purchasesModule, __esModule: true };
      }
      if (request === "react-native-purchases-ui") {
        return { ...purchasesUiModule, __esModule: true };
      }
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

test("store products use localized full prices and reject mismatched billing periods", async () => {
  const revenueCat = loadRevenueCat({
    purchasesModule: {
      default: {
        setLogHandler: () => {},
        setLogLevel: async () => {},
        configure: () => {},
        getOfferings: async () => ({
          current: {
            availablePackages: [
              {
                identifier: "liaoran_pro_yearly",
                product: {
                  identifier: "pro-year",
                  priceString: "S$129.98",
                  subscriptionPeriod: "P1Y",
                },
              },
              {
                identifier: "liaoran_max_monthly",
                product: {
                  identifier: "wrong-year",
                  priceString: "S$259.98",
                  subscriptionPeriod: "P1Y",
                },
              },
            ],
          },
        }),
      },
      LOG_LEVEL: { DEBUG: "debug" },
    },
  });
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(await revenueCat.loadRevenueCatProducts(billingConfig())),
    ),
    {
      liaoran_pro_yearly: {
        packageIdentifier: "liaoran_pro_yearly",
        productIdentifier: "pro-year",
        priceString: "S$129.98",
        interval: "yearly",
      },
    },
  );
});

test("restore purchases works before the backend has recognized a paid plan", async () => {
  const calls = [];
  const revenueCat = loadRevenueCat({
    purchasesModule: {
      default: {
        setLogHandler: () => {},
        setLogLevel: async () => {},
        configure: (input) => calls.push(input.appUserID),
        restorePurchases: async () => calls.push("restore"),
      },
      LOG_LEVEL: { DEBUG: "debug" },
    },
  });
  await revenueCat.restoreRevenueCatPurchases(billingConfig());
  assert.deepEqual(calls, ["user-1", "restore"]);
});

test("purchases a selected RevenueCat custom package from the current offering", async () => {
  const packageToBuy = { identifier: "liaoran_max_yearly" };
  const purchaseCalls = [];
  const revenueCat = loadRevenueCat({
    purchasesModule: {
      default: {
        setLogHandler: () => {},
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

test("maps plan intervals to RevenueCat package identifiers", () => {
  const iosRevenueCat = loadRevenueCat({ platform: "ios" });
  const androidRevenueCat = loadRevenueCat({ platform: "android" });

  assert.equal(
    iosRevenueCat.revenueCatPackageForPlan("pro", "monthly"),
    "liaoran_pro_monthly",
  );
  assert.equal(
    iosRevenueCat.revenueCatPackageForPlan("max", "yearly"),
    "liaoran_max_yearly",
  );
  assert.equal(
    androidRevenueCat.revenueCatPackageForPlan("pro", "monthly"),
    "liaoran_pro_monthly",
  );
  assert.equal(
    androidRevenueCat.revenueCatPackageForPlan("max", "yearly"),
    "liaoran_max_yearly",
  );
});

test("detects whether RevenueCat is configured for the current platform", () => {
  const iosRevenueCat = loadRevenueCat({ platform: "ios" });
  const androidRevenueCat = loadRevenueCat({ platform: "android" });

  assert.equal(
    iosRevenueCat.isRevenueCatConfiguredForCurrentPlatform({
      available: true,
      appUserId: "user-1",
      platformApiKeys: { ios: "appl_public_key", android: null },
    }),
    true,
  );
  assert.equal(
    androidRevenueCat.isRevenueCatConfiguredForCurrentPlatform({
      available: true,
      appUserId: "user-1",
      platformApiKeys: { ios: "appl_public_key", android: null },
    }),
    false,
  );
  assert.equal(
    androidRevenueCat.isRevenueCatConfiguredForCurrentPlatform({
      available: true,
      appUserId: "user-1",
      platformApiKeys: { ios: null, android: "goog_public_key" },
    }),
    true,
  );
  assert.equal(
    androidRevenueCat.isRevenueCatConfiguredForCurrentPlatform({
      available: false,
      appUserId: "user-1",
      platformApiKeys: { ios: null, android: "goog_public_key" },
    }),
    false,
  );
});

test("purchases a selected Android RevenueCat package mapped through the offering", async () => {
  const packageToBuy = { identifier: "liaoran_max_yearly" };
  const purchaseCalls = [];
  const revenueCat = loadRevenueCat({
    platform: "android",
    purchasesModule: {
      default: {
        setLogHandler: () => {},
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
        setLogHandler: () => {},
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
    "liaoran_pro:monthly-auto",
  );

  assert.deepEqual(JSON.parse(JSON.stringify(result)), { purchased: true });
  assert.deepEqual(JSON.parse(JSON.stringify(purchaseCalls)), [
    [
      packageToBuy,
      null,
      {
        oldProductIdentifier: "liaoran_pro:monthly-auto",
        replacementMode: "WITHOUT_PRORATION",
      },
    ],
  ]);
});

test("does not sync when the user cancels a RevenueCat package purchase", async () => {
  const revenueCat = loadRevenueCat({
    purchasesModule: {
      default: {
        setLogHandler: () => {},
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

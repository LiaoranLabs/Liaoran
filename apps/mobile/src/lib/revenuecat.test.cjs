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
        return {
          ...purchasesModule,
          default: {
            invalidateCustomerInfoCache: async () => {},
            getCustomerInfo: async () => ({ activeSubscriptions: [] }),
            ...purchasesModule?.default,
          },
          __esModule: true,
        };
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
    platformApiKeys: { ios: "appl_public_key", android: "test_public_key" },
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

test("a store subscription takes its billing interval from the offering product it bought", () => {
  const { storeSubscriptionInterval } = loadRevenueCat();
  const products = {
    liaoran_pro_monthly: { productIdentifier: "liaoran_pro_monthly", interval: "monthly" },
    liaoran_max_yearly: { productIdentifier: "liaoran_max_yearly_v2", interval: "yearly" },
  };
  const interval = (provider, providerProductId) =>
    storeSubscriptionInterval(products, { provider, providerProductId });

  assert.equal(interval("revenuecat", "liaoran_max_yearly_v2"), "yearly");
  assert.equal(interval("revenuecat", "liaoran_pro_monthly"), "monthly");
  assert.equal(interval("revenuecat", "liaoran_max_yearly"), null);
  assert.equal(interval("revenuecat", "liaoran_pro"), null);
  assert.equal(interval("revenuecat", null), null);
  assert.equal(interval("stripe", "liaoran_pro_monthly"), null);
  assert.equal(storeSubscriptionInterval(products, null), null);
  assert.equal(
    storeSubscriptionInterval(undefined, { provider: "revenuecat", providerProductId: "liaoran_pro_monthly" }),
    null,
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
  const packageToBuy = {
    identifier: "liaoran_max_yearly",
    product: { subscriptionPeriod: "P1Y" },
  };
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
  const packageToBuy = {
    identifier: "liaoran_max_yearly",
    product: { subscriptionPeriod: "P1Y" },
  };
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

test("passes the current Play subscription without its base plan and the chosen replacement mode for Android plan changes only", async () => {
  const packageToBuy = {
    identifier: "liaoran_max_monthly",
    product: { subscriptionPeriod: "P1M" },
  };
  const changesOn = async (platform, modes) => {
    const purchaseCalls = [];
    const revenueCat = loadRevenueCat({
      platform,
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
    for (const mode of modes) {
      const result = await revenueCat.purchaseRevenueCatPackage(
        billingConfig(),
        "liaoran_max_monthly",
        "liaoran_pro:monthly-auto",
        mode,
      );
      assert.deepEqual(JSON.parse(JSON.stringify(result)), { purchased: true });
    }
    return JSON.parse(JSON.stringify(purchaseCalls));
  };

  assert.deepEqual(
    await changesOn("android", [undefined, "CHARGE_FULL_PRICE", "DEFERRED"]),
    ["WITHOUT_PRORATION", "CHARGE_FULL_PRICE", "DEFERRED"].map(
      (replacementMode) => [
        packageToBuy,
        null,
        { oldProductIdentifier: "liaoran_pro", replacementMode },
      ],
    ),
  );
  assert.deepEqual(await changesOn("ios", ["DEFERRED"]), [
    [packageToBuy, null, null],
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
            availablePackages: [{
              identifier: "liaoran_pro_monthly",
              product: { subscriptionPeriod: "P1M" },
            }],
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

test("reports a purchase the store holds for approval as pending, an invalid purchase with the store's own reason, and other store errors as failures", async () => {
  const purchaseWith = (code, underlyingErrorMessage) =>
    loadRevenueCat({
      purchasesModule: {
        default: {
          setLogHandler: () => {},
          setLogLevel: async () => {},
          configure: () => {},
          PURCHASES_ERROR_CODE: {
            PAYMENT_PENDING_ERROR: "20",
            PURCHASE_INVALID_ERROR: "4",
          },
          getOfferings: async () => ({
            current: {
              availablePackages: [{
                identifier: "liaoran_pro_monthly",
                product: { subscriptionPeriod: "P1M" },
              }],
            },
          }),
          purchasePackage: async () => {
            throw Object.assign(new Error("store error"), {
              code,
              underlyingErrorMessage,
            });
          },
        },
        LOG_LEVEL: { DEBUG: "debug" },
      },
    }).purchaseRevenueCatPackage(billingConfig(), "liaoran_pro_monthly");

  assert.deepEqual(JSON.parse(JSON.stringify(await purchaseWith("20"))), {
    purchased: false,
    pending: true,
  });
  await assert.rejects(purchaseWith("2"), { message: "store error" });
  await assert.rejects(purchaseWith("2", "The store is busy."), {
    message: "store error",
  });
  await assert.rejects(purchaseWith("4", ""), { message: "store error" });
  await assert.rejects(purchaseWith("4", "This build is not published."), {
    message: "This build is not published.",
  });
});

test("rejects a changed offering with the wrong renewal period before charging", async () => {
  for (const platform of ["ios", "android"]) {
    let purchaseCalls = 0;
    const revenueCat = loadRevenueCat({
      platform,
      purchasesModule: {
        default: {
          setLogHandler: () => {},
          setLogLevel: async () => {},
          configure: () => {},
          getOfferings: async () => ({
            current: {
              availablePackages: [{
                identifier: "liaoran_pro_monthly",
                product: { subscriptionPeriod: "P1Y" },
              }],
            },
          }),
          purchasePackage: async () => { purchaseCalls += 1; },
        },
        LOG_LEVEL: { DEBUG: "debug" },
      },
    });
    await assert.rejects(
      revenueCat.purchaseRevenueCatPackage(billingConfig(), "liaoran_pro_monthly"),
      /must use a P1M subscription/,
    );
    assert.equal(purchaseCalls, 0);
  }
});


test("blocks cross-group purchases while a legacy App Store Max subscription is active", async () => {
  for (const legacyId of ["liaoran_max_monthly", "liaoran_max_yearly"]) {
    let purchaseCalls = 0;
    const calls = [];
    const revenueCat = loadRevenueCat({
      purchasesModule: {
        default: {
          setLogHandler: () => {},
          setLogLevel: async () => {},
          configure: () => {},
          getOfferings: async () => ({
            current: {
              availablePackages: [{
                identifier: "liaoran_pro_monthly",
                product: { identifier: "liaoran_pro_monthly", subscriptionPeriod: "P1M" },
              }],
            },
          }),
          invalidateCustomerInfoCache: async () => { calls.push("invalidate"); },
          getCustomerInfo: async () => {
            calls.push("refresh");
            return { activeSubscriptions: [legacyId] };
          },
          purchasePackage: async () => { purchaseCalls += 1; },
        },
        LOG_LEVEL: { DEBUG: "debug" },
      },
    });
    await assert.rejects(
      revenueCat.purchaseRevenueCatPackage(billingConfig(), "liaoran_pro_monthly"),
      (error) => error instanceof revenueCat.LegacyAppStoreSubscriptionError,
    );
    assert.deepEqual(calls, ["invalidate", "refresh"]);
    assert.equal(purchaseCalls, 0);
  }
});

test("rejects a retired Apple product if an offering still points at the old group", async () => {
  let purchaseCalls = 0;
  const revenueCat = loadRevenueCat({
    purchasesModule: {
      default: {
        setLogHandler: () => {},
        setLogLevel: async () => {},
        configure: () => {},
        getOfferings: async () => ({
          current: {
            availablePackages: [{
              identifier: "liaoran_max_monthly",
              product: { identifier: "liaoran_max_monthly", subscriptionPeriod: "P1M" },
            }],
          },
        }),
        purchasePackage: async () => { purchaseCalls += 1; },
      },
      LOG_LEVEL: { DEBUG: "debug" },
    },
  });
  await assert.rejects(
    revenueCat.purchaseRevenueCatPackage(billingConfig(), "liaoran_max_monthly"),
    /no longer available/,
  );
  assert.equal(purchaseCalls, 0);
});

test("uses replacement Max products while preserving expired legacy purchase history", async () => {
  for (const [packageId, productId, period] of [
    ["liaoran_max_monthly", "liaoran_max_monthly_v2", "P1M"],
    ["liaoran_max_yearly", "liaoran_max_yearly_v2", "P1Y"],
  ]) {
    const selected = { identifier: packageId, product: { identifier: productId, subscriptionPeriod: period } };
    const purchases = [];
    const revenueCat = loadRevenueCat({
      purchasesModule: {
        default: {
          setLogHandler: () => {},
          setLogLevel: async () => {},
          configure: () => {},
          getOfferings: async () => ({ current: { availablePackages: [selected] } }),
          getCustomerInfo: async () => ({
            activeSubscriptions: ["liaoran_pro_monthly"],
            allPurchasedProductIdentifiers: ["liaoran_max_monthly", "liaoran_pro_monthly"],
          }),
          purchasePackage: async (...args) => { purchases.push(args); },
        },
        LOG_LEVEL: { DEBUG: "debug" },
      },
    });
    const result = await revenueCat.purchaseRevenueCatPackage(billingConfig(), packageId);
    assert.equal(result.purchased, true);
    assert.deepEqual(purchases, [[selected, null, null]]);
  }
});

test("keeps RevenueCat Test Store purchases separate from retired App Store products", async () => {
  let purchaseCalls = 0;
  const revenueCat = loadRevenueCat({
    purchasesModule: {
      default: {
        setLogHandler: () => {},
        setLogLevel: async () => {},
        configure: () => {},
        getOfferings: async () => ({
          current: {
            availablePackages: [{
              identifier: "liaoran_max_monthly",
              product: { identifier: "liaoran_max_monthly", subscriptionPeriod: "P1M" },
            }],
          },
        }),
        getCustomerInfo: async () => { throw new Error("App Store check must not run"); },
        purchasePackage: async () => { purchaseCalls += 1; },
      },
      LOG_LEVEL: { DEBUG: "debug" },
    },
  });
  const config = billingConfig();
  config.platformApiKeys.ios = "test_public_key";
  assert.equal((await revenueCat.purchaseRevenueCatPackage(config, "liaoran_max_monthly")).purchased, true);
  assert.equal(purchaseCalls, 1);
});

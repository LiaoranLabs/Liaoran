import { fileURLToPath, URL } from "node:url";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const aiEntry = fileURLToPath(
  new URL("./node_modules/ai/dist/index.mjs", import.meta.url),
);
// pg requires the CJS protocol entry; Vite otherwise selects its ESM export
// while loading that require() inside workerd's CommonJS shim.
const require = createRequire(import.meta.url);
const pgRequire = createRequire(require.resolve("pg"));

export interface CloudTestConfigOptions {
  include?: string[];
  globalSetup?: string[];
  bindings?: Record<string, string>;
  testTimeout?: number;
}

export function createCloudTestConfig(options: CloudTestConfigOptions = {}) {
  return defineConfig({
    plugins: [
      cloudflareTest(({ inject }) => ({
        main: "./src/test-worker.ts",
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          hyperdrives: { HYPERDRIVE: inject("testPostgresUrl") },
          bindings: {
            IS_DEV: "1",
            // Tests that need a provider supply it explicitly, not via .dev.vars.
            AI_PROVIDER: "",
            AI_USAGE_DETAIL_MODE: "all",
            // Baseline accounting fixtures use no markup; margin tests override it.
            AI_CREDIT_RULES_JSON: {
              costMultiplier: 1,
              minimumUsdPerRun: 0,
              roundingDecimalPlaces: 6,
            },
            WORKSPACE_SHARE_SIGNING_KEY:
              "test-workspace-share-signing-key-at-least-32-chars",
            ...options.bindings,
          },
        },

        remoteBindings: false,
      })),
    ],
    test: {
      include: options.include ?? ["test/**/*.test.ts"],
      globalSetup: ["test/global-setup.ts", ...(options.globalSetup ?? [])],
      setupFiles: ["test/setup.ts"],
      // PostgreSQL is external to workerd's per-file storage isolation.
      fileParallelism: false,
      maxConcurrency: 1,
      testTimeout: options.testTimeout ?? 30_000,
      hookTimeout: 30_000,
    },
    resolve: {
      alias: [
        { find: /^ai$/, replacement: aiEntry },
        { find: "pg-protocol", replacement: pgRequire.resolve("pg-protocol") },
        {
          find: "pg-cloudflare",
          replacement: join(
            dirname(pgRequire.resolve("pg-cloudflare/package.json")),
            "dist/index.js",
          ),
        },
      ],
    },
  });
}

export default createCloudTestConfig();

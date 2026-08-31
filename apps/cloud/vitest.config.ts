import { fileURLToPath } from "node:url";
import {
  cloudflareTest,
  readD1Migrations,
} from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const aiEntry = fileURLToPath(
  new URL("./node_modules/ai/dist/index.mjs", import.meta.url),
);





const controlMigrations = await readD1Migrations("./migrations/control");

export default defineConfig({
  plugins: [
    cloudflareTest({




      main: "./src/test-worker.ts",
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {


        bindings: {
          IS_DEV: "1",
          TEST_MIGRATIONS: controlMigrations,
          WORKSPACE_SHARE_SIGNING_KEY:
            "test-workspace-share-signing-key-at-least-32-chars",
        },
      },


      isolatedStorage: true,






      remoteBindings: false,
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
  },
  resolve: {




    alias: { ai: aiEntry },
  },
});

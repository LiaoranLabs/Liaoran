import { fileURLToPath } from "node:url";
import {
  cloudflareTest,
  readD1Migrations,
} from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const aiEntry = fileURLToPath(
  new URL("./node_modules/ai/dist/index.mjs", import.meta.url),
);

// Read the control-D1 migrations at Node-config time so the inner
// workerd isolate can apply them once via `applyD1Migrations`. Without
// this, the empty in-memory D1 has no `user` / `user_databases` / etc.
// tables and every provisionUser call fails with SQLITE_ERROR.
const controlMigrations = await readD1Migrations("./migrations/control");

export default defineConfig({
  plugins: [
    cloudflareTest({
      // Slim entry that stubs DOs; the production entry pulls
      // better-auth (deep-import) and @cloudflare/think (bare
      // `import "ai"`) which workerd inside vitest-pool-workers can't
      // resolve. See src/test-worker.ts for the full story.
      main: "./src/test-worker.ts",
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        // IS_DEV switches D1Manager to LocalD1Vault, matching `wrangler
        // dev`. TEST_MIGRATIONS is consumed by tests/setup.ts to apply
        // the control schema once per test file.
        bindings: { IS_DEV: "1", TEST_MIGRATIONS: controlMigrations },
      },
      // Each test file gets a fresh DO + D1 + R2 — no cross-file
      // bleed-through.
      isolatedStorage: true,
      // vitest-pool-workers 0.16+ defaults remoteBindings to true,
      // which pushes the worker to an edge-preview slot so AI / other
      // remote-only bindings work. Edge-preview can't co-exist with
      // local Durable Objects (this worker has 4), so the boot fails
      // with `Durable Object bindings 'LiaoranTaskAgent', ... cannot
      // be used with edge preview`. Tests never invoke AI, so disable.
      remoteBindings: false,
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
  },
  resolve: {
    // Vite's package-entry resolver chokes on the `ai` package when
    // the worker entry transitively imports it. Pointing the bare
    // specifier at the built ESM bypasses the failing entry-resolution
    // step (workerd loads .mjs directly).
    alias: { ai: aiEntry },
  },
});

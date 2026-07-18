import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import svgr from "vite-plugin-svgr";
import tsconfigPaths from "vite-tsconfig-paths";
// The displayed app version has a single source: the monorepo root
// package.json (mobile's app.config.js reads the same file).
import rootPackage from "../../package.json";

const crossOriginIsolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(rootPackage.version),
  },
  plugins: [
    react(),
    // `@/*` alias is read from tsconfig paths (single source of truth) —
    // no need to also declare it under resolve.alias here.
    tsconfigPaths(),
    // Import SVGs as React components via `?react` (see LogoMark).
    svgr(),
    tailwindcss(),
  ],
  build: {
    rollupOptions: {
      output: {
        // Route-level React.lazy imports were creating dozens of tiny chunks.
        // Keep source-level lazy boundaries, but emit the app as one JS bundle
        // so the browser does not request a long tail of modules.
        inlineDynamicImports: true,
      },
    },
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: ["host.docker.internal"],
    headers: crossOriginIsolationHeaders,
    port: 5173,
    proxy: {
      // apps/cloud (wrangler dev) is the backend. All three blocks
      // target http://; `ws: true` opts the path into WebSocket
      // upgrade handling on top. Using ws:// as the target breaks
      // regular HTTP requests on the same prefix, which matters
      // because useAgentChat does both an HTTP GET on
      // /agents/<slug>/<name>/get-messages and a WS upgrade on
      // /agents/<slug>/<name>.
      "/api": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
      "/ws": {
        target: "http://localhost:8787",
        ws: true,
        changeOrigin: true,
      },
      "^/agents/(liaoran-task-agent|user-workspace)(/|$)": {
        target: "http://localhost:8787",
        ws: true,
        changeOrigin: true,
      },
    },
  },
  preview: {
    headers: crossOriginIsolationHeaders,
  },
  // @ts-expect-error vitest config — not in vite's type but picked up by vitest
  test: {
    globals: true,
  },
});

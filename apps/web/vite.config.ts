import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vite";

const crossOriginIsolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("/posthog-js/")) return "vendor-analytics";

          return "vendor";
        },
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

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { configDefaults } from "vitest/config";
import { defineConfig } from "vite";
import svgr from "vite-plugin-svgr";
import tsconfigPaths from "vite-tsconfig-paths";

import rootPackage from "../../package.json";

const crossOriginIsolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(rootPackage.version),
  },
  plugins: [react(), tsconfigPaths(), svgr(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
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
  test: {
    globals: true,
    exclude: [...configDefaults.exclude, "dist/**", "**/*.test.cjs"],
  },
});

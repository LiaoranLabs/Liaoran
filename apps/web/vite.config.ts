import tailwindcss from "@tailwindcss/vite";
import { landingLocale } from "@liaoran/shared/locales/landing";
import react from "@vitejs/plugin-react";
import { configDefaults } from "vitest/config";
import { defineConfig } from "vite";
import svgr from "vite-plugin-svgr";
import tsconfigPaths from "vite-tsconfig-paths";

import rootPackage from "../../package.json";
import { withLinkPreview } from "../../scripts/link-preview.cjs";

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
    tsconfigPaths(),
    svgr(),
    tailwindcss(),
    {
      name: "localized-landing-pages",
      transformIndexHtml(html, context) {
        if (!context.server) return;
        const path = (context.originalUrl ?? context.path).split("?")[0];
        return withLinkPreview(html, landingLocale(path) === "zh-CN" ? "zh" : "en");
      },
      generateBundle: {
        order: "post",
        handler(_, bundle) {
          const index = bundle["index.html"];
          if (index?.type !== "asset") return;
          const html = String(index.source);
          index.source = withLinkPreview(html, "en");
          this.emitFile({
            type: "asset",
            fileName: "en/index.html",
            source: index.source,
          });
          this.emitFile({
            type: "asset",
            fileName: "zh/index.html",
            source: withLinkPreview(html, "zh"),
          });
        },
      },
    },
  ],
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

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig, type Plugin } from "vite";
import { browserObfuscationOptions, obfuscateCode } from "../server/scripts/obfuscate-file.mjs";

function isThirdPartyChunk(fileName: string, moduleIds: string[]) {
  if (fileName.startsWith("vendor-")) return true;
  return (
    moduleIds.length > 0 &&
    moduleIds.every((id) => id.includes("node_modules") || id.startsWith("\0"))
  );
}

function obfuscateBuildAssets(): Plugin {
  return {
    name: "liaoran:web-obfuscate",
    apply: "build",
    generateBundle(_options, bundle) {
      console.log("\nObfuscate files");

      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== "chunk" || !fileName.endsWith(".js")) {
          continue;
        }

        if (isThirdPartyChunk(fileName, Object.keys(output.modules))) {
          console.log(`Skipping third-party ${fileName}...`);
          continue;
        }

        console.log(`Obfuscating ${fileName}...`);
        output.code = obfuscateCode(output.code, browserObfuscationOptions);
      }

      console.log("Obfuscate done");
    },
  };
}

const skipObfuscation =
  process.env.LIAORAN_SKIP_OBFUSCATION === "1" || process.env.LIAORAN_SKIP_OBFUSCATION === "true";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    ...(skipObfuscation ? [] : [obfuscateBuildAssets()]),
  ],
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
    port: 5173,
    proxy: {
      // apps/cloud (wrangler dev) is the active backend. Legacy
      // apps/server on :3000 still runs under `pnpm dev` but the React
      // app no longer talks to it.
      "/api": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
      "/ws": {
        target: "ws://localhost:8787",
        ws: true,
      },
      // Think DOs (LiaoranTaskAgent, etc.) are reached over WebSocket
      // at /agents/<binding-kebab>/<name>; routeAgentRequest in
      // apps/cloud/src/worker.ts handles the upgrade.
      "/agents": {
        target: "ws://localhost:8787",
        ws: true,
        changeOrigin: true,
      },
    },
  },
  // @ts-expect-error vitest config — not in vite's type but picked up by vitest
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    globals: true,
  },
});

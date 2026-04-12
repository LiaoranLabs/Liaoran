import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vite";
// @ts-ignore no type declarations
import { viteObfuscateFile } from "vite-plugin-obfuscator";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // @ts-ignore plugin uses deprecated vite 5 API but works fine
    viteObfuscateFile({
      compact: true,
      controlFlowFlattening: true,
      controlFlowFlatteningThreshold: 0.5,
      deadCodeInjection: true,
      deadCodeInjectionThreshold: 0.3,
      stringArray: true,
      stringArrayEncoding: ["base64"],
      stringArrayThreshold: 0.5,
      renameGlobals: false,
      selfDefending: false,
      splitStrings: true,
      splitStringsChunkLength: 8,
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: ["host.docker.internal"],
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
      "/ws": {
        target: "ws://localhost:3000",
        ws: true,
      },
    },
  },
});

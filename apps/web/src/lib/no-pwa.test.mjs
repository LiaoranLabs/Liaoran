import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const repoRoot = resolve(webRoot, "../..");

function readWeb(relativePath) {
  return readFileSync(resolve(webRoot, relativePath), "utf8");
}

function existsWeb(relativePath) {
  return existsSync(resolve(webRoot, relativePath));
}

function readRepo(relativePath) {
  return readFileSync(resolve(repoRoot, relativePath), "utf8");
}

describe("web PWA removal contract", () => {
  it("does not ship PWA install metadata or registration code", () => {
    const packageJson = JSON.parse(readWeb("package.json"));
    const dependencies = {
      ...packageJson.dependencies,
      ...packageJson.devDependencies,
    };

    expect(dependencies).not.toHaveProperty("vite-plugin-pwa");
    expect(dependencies).not.toHaveProperty("workbox-precaching");
    expect(dependencies).not.toHaveProperty("workbox-routing");

    expect(readWeb("vite.config.ts")).not.toMatch(
      /VitePWA|vite-plugin-pwa|workbox/i,
    );
    expect(readWeb("index.html")).not.toMatch(
      /manifest\.webmanifest|apple-touch-icon|mobile-web-app-capable|apple-mobile-web-app|theme-color/i,
    );
    expect(readWeb("src/main.tsx")).not.toMatch(
      /registerServiceWorker|serviceWorker\.register|\/sw\.js/,
    );
    expect(readRepo("pnpm-lock.yaml")).not.toMatch(
      /vite-plugin-pwa|workbox-/,
    );

    expect(existsWeb("src/pwa.ts")).toBe(false);
    expect(existsWeb("src/sw.ts")).toBe(false);
    expect(existsWeb("public/manifest.webmanifest")).toBe(false);
    expect(existsWeb("public/icons/icon-1024.png")).toBe(false);
    expect(existsWeb("public/icons/apple-touch-icon-180x180.png")).toBe(false);
    expect(existsWeb("public/icons/maskable-icon-512x512.png")).toBe(false);
  });

  it("keeps only a decommission shim for existing service-worker installs", () => {
    const sw = readWeb("public/sw.js");
    expect(sw).toMatch(/registration\.unregister/);
    expect(sw).not.toMatch(/workbox|precache|manifest/i);
  });
});

#!/usr/bin/env node
const { copyFileSync, existsSync, mkdirSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const { spawnSync } = require("node:child_process");

const rootDir = resolve(__dirname, "..");
const sourceLogo = resolve(rootDir, "logo.svg");

const svgCopies = [
  resolve(rootDir, "apps/web/public/logo.svg"),
];

const pngOutputs = [
  resolve(rootDir, "apps/web/public/icons/icon-1024.png"),
  resolve(rootDir, "apps/mobile/assets/icon.png"),
  resolve(rootDir, "apps/mobile/assets/adaptive-icon.png"),
  resolve(rootDir, "apps/mobile/assets/favicon.png"),
  resolve(rootDir, "apps/desktop/build/icon.png"),
];

function ensureParent(file) {
  mkdirSync(dirname(file), { recursive: true });
}

function copySvgAssets() {
  for (const target of svgCopies) {
    ensureParent(target);
    copyFileSync(sourceLogo, target);
    console.log(`copied ${target}`);
  }
}

function loadSharp() {
  const candidates = [
    "sharp",
    resolve(rootDir, "node_modules/.pnpm/sharp@0.34.5/node_modules/sharp"),
  ];
  for (const id of candidates) {
    try {
      return require(id);
    } catch {
      // Try the next resolution path.
    }
  }
  return null;
}

function commandExists(command) {
  const result = spawnSync("sh", ["-lc", `command -v ${command}`], {
    encoding: "utf8",
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

async function renderWithSharp(sharp, target) {
  await sharp(sourceLogo)
    .resize(1024, 1024, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toFile(target);
}

function renderWithCommand(command, target) {
  if (command === "rsvg-convert") {
    return spawnSync(command, [
      "-w",
      "1024",
      "-h",
      "1024",
      sourceLogo,
      "-o",
      target,
    ]);
  }
  if (command === "magick") {
    return spawnSync(command, [
      sourceLogo,
      "-resize",
      "1024x1024",
      "-background",
      "none",
      "-gravity",
      "center",
      "-extent",
      "1024x1024",
      target,
    ]);
  }
  return spawnSync(command, [
    sourceLogo,
    "-resize",
    "1024x1024",
    "-background",
    "none",
    "-gravity",
    "center",
    "-extent",
    "1024x1024",
    target,
  ]);
}

async function generatePngAssets() {
  const sharp = loadSharp();
  const command =
    !sharp &&
    (commandExists("rsvg-convert") ||
      commandExists("magick") ||
      commandExists("convert"));

  if (!sharp && !command) {
    console.warn(
      "No SVG rasterizer found; skipped optional generated PNG compatibility assets.",
    );
    console.warn(
      "Install sharp optional dependencies or provide rsvg-convert/ImageMagick to regenerate PNGs.",
    );
    return;
  }

  for (const target of pngOutputs) {
    ensureParent(target);
    if (sharp) {
      await renderWithSharp(sharp, target);
    } else {
      const result = renderWithCommand(command, target);
      if (result.status !== 0) {
        const stderr = result.stderr?.toString().trim();
        throw new Error(
          `Failed to render ${target}${stderr ? `: ${stderr}` : ""}`,
        );
      }
    }
    console.log(`generated ${target}`);
  }
}

async function main() {
  if (!existsSync(sourceLogo)) {
    throw new Error(`Missing source logo: ${sourceLogo}`);
  }
  copySvgAssets();
  await generatePngAssets();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

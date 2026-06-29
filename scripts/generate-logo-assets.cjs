#!/usr/bin/env node
const {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, resolve } = require("node:path");
const { spawnSync } = require("node:child_process");

const rootDir = resolve(__dirname, "..");
const sourceLogo = resolve(rootDir, "logo.svg");

const svgCopies = [
  resolve(rootDir, "apps/web/public/logo.svg"),
];

const CANVAS_SIZE = 1024;
const ADAPTIVE_ICON_SCALE = 0.625;
// Maskable icons are cropped to a safe zone (inner ~80%); pad the logo so
// the circle/squircle mask never clips it. Solid background required.
const MASKABLE_ICON_SCALE = 0.7;
const BRAND_BACKGROUND = "#0b0f14";

const webIconDir = resolve(rootDir, "apps/web/public/icons");

const pngOutputs = [
  { target: resolve(webIconDir, "icon-1024.png") },
  // Web PWA icons. Only the two SVG can't cover: iOS apple-touch (no SVG
  // support) and a padded maskable (a bare logo gets clipped by the
  // adaptive mask). The manifest `any` icon + favicon stay on logo.svg.
  // `size` resizes the 1024 canvas; the solid background avoids
  // transparency on home screens / install prompts.
  {
    target: resolve(webIconDir, "apple-touch-icon-180x180.png"),
    size: 180,
    background: BRAND_BACKGROUND,
  },
  {
    target: resolve(webIconDir, "maskable-icon-512x512.png"),
    size: 512,
    scale: MASKABLE_ICON_SCALE,
    background: BRAND_BACKGROUND,
  },
  { target: resolve(rootDir, "apps/mobile/assets/icon.png") },
  {
    target: resolve(rootDir, "apps/mobile/assets/adaptive-icon.png"),
    scale: ADAPTIVE_ICON_SCALE,
  },
  { target: resolve(rootDir, "apps/mobile/assets/favicon.png") },
  { target: resolve(rootDir, "apps/desktop/build/icon.png") },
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

function buildCanvasSvg(scale = 1, background) {
  const source = readFileSync(sourceLogo, "utf8");
  const viewBox = source
    .match(/viewBox="([^"]+)"/)?.[1]
    ?.split(/\s+/)
    .map(Number);
  if (!viewBox || viewBox.length !== 4) {
    throw new Error(`Missing or unsupported viewBox in ${sourceLogo}`);
  }
  const [, , sourceWidth, sourceHeight] = viewBox;
  const inner = source
    .replace(/<\?xml[^>]*>\s*/i, "")
    .replace(/<svg\b[^>]*>/i, "")
    .replace(/<\/svg>\s*$/i, "");
  const fittedSize = CANVAS_SIZE * scale;
  const transformScale = fittedSize / Math.max(sourceWidth, sourceHeight);
  const x = (CANVAS_SIZE - sourceWidth * transformScale) / 2;
  const y = (CANVAS_SIZE - sourceHeight * transformScale) / 2;
  const backgroundRect = background
    ? `  <rect x="0" y="0" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}" fill="${background}"/>\n`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}" viewBox="0 0 ${CANVAS_SIZE} ${CANVAS_SIZE}">
${backgroundRect}  <g transform="translate(${x} ${y}) scale(${transformScale})">
${inner}
  </g>
</svg>
`;
}

async function renderWithSharp(sharp, target, scale, background, size) {
  const image = sharp(Buffer.from(buildCanvasSvg(scale, background)));
  if (size && size !== CANVAS_SIZE) image.resize(size, size);
  await image.png().toFile(target);
}

function renderWithCommand(command, target, scale, background, size) {
  const dimension = size ?? CANVAS_SIZE;
  const tempSvg = resolve(
    tmpdir(),
    `liaoran-logo-${process.pid}-${scale}-${dimension}.svg`,
  );
  writeFileSync(tempSvg, buildCanvasSvg(scale, background));
  try {
    if (command === "rsvg-convert") {
      return spawnSync(command, [
        "-w",
        String(dimension),
        "-h",
        String(dimension),
        tempSvg,
        "-o",
        target,
      ]);
    }
    return spawnSync(command, [
      tempSvg,
      "-resize",
      `${dimension}x${dimension}`,
      target,
    ]);
  } finally {
    unlinkSync(tempSvg);
  }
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

  for (const { target, scale = 1, background, size } of pngOutputs) {
    ensureParent(target);
    if (sharp) {
      await renderWithSharp(sharp, target, scale, background, size);
    } else {
      const result = renderWithCommand(command, target, scale, background, size);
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

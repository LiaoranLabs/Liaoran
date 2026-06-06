const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readLoginSource() {
  return readFileSync(resolve(mobileRoot, "app/(auth)/login.tsx"), "utf8");
}

function readSocialProviderLogoSource() {
  return readFileSync(resolve(mobileRoot, "src/auth/social-provider-logo.tsx"), "utf8");
}

test("native and RNW login render the app logo with brand and slogan", () => {
  const source = readLoginSource();

  assert.match(source, /import \{[\s\S]*Image[\s\S]*\} from "react-native";/);
  assert.match(source, /const LOGO_SOURCE = require\("\.\.\/\.\.\/assets\/icon\.png"\);/);
  assert.match(source, /accessibilityLabel=\{t\("login\.logoAlt"\)\}/);
  assert.match(source, /\{t\("brand\.displayName"\)\}/);
  assert.match(source, /\{t\("login\.title"\)\}/);
});

test("native and RNW social buttons render provider logos instead of text initials", () => {
  const source = readLoginSource();
  const logoSource = readSocialProviderLogoSource();

  assert.match(source, /import \{ SocialProviderLogo \} from "\.\.\/\.\.\/src\/auth\/social-provider-logo";/);
  assert.match(source, /<SocialProviderLogo\s+provider=\{provider\}/);
  assert.doesNotMatch(source, /\{buttonStyles\.mark\}/);
  assert.match(logoSource, /github-invertocat-white\.svg/);
  assert.match(logoSource, /google-g\.svg/);
  assert.match(logoSource, /apple-logo-white\.svg/);
  assert.doesNotMatch(logoSource, /<Svg[\s>]|<Path[\s>]|viewBox=|require\(/);
});

test("mobile bundles SVG logo files through Metro instead of raster fallbacks", () => {
  const metroSource = readFileSync(
    resolve(mobileRoot, "metro.config.js"),
    "utf8",
  );
  const svgTypesSource = readFileSync(resolve(mobileRoot, "svg.d.ts"), "utf8");

  assert.match(metroSource, /react-native-svg-transformer\/expo/);
  assert.match(metroSource, /assetExts\.filter\(\(ext\) => ext !== "svg"\)/);
  assert.match(metroSource, /sourceExts, "svg"/);
  assert.match(svgTypesSource, /declare module "\*\.svg"/);
});

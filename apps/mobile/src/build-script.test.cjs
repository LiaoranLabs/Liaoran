const assert = require("node:assert/strict");
const {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
const { writeCloudflarePagesFiles } = require("../scripts/write-rnw-cloudflare-files.cjs");

const mobileRoot = resolve(__dirname, "..");

function createBrowserChromeDocument() {
  const metas = new Map();
  const makeStyle = () => ({
    backgroundColor: "",
    values: {},
    setProperty(name, value) {
      this.values[name] = value;
    },
  });
  const document = {
    documentElement: { style: makeStyle() },
    body: { style: makeStyle() },
    head: {
      appendChild(node) {
        if (node.name) metas.set(node.name, node);
      },
    },
    addEventListener() {
      throw new Error("Unexpected deferred body background update");
    },
    createElement(tagName) {
      assert.equal(tagName, "meta");
      return { content: "", name: "" };
    },
    querySelector(selector) {
      const match = selector.match(/^meta\[name="([^"]+)"\]$/);
      return match ? metas.get(match[1]) ?? null : null;
    },
  };

  return {
    document,
    getMeta(name) {
      return metas.get(name);
    },
  };
}

function createLocalStorage(initialEntries = []) {
  const values = new Map(initialEntries);

  return {
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
  };
}

function extractScript(html, id) {
  const match = html.match(
    new RegExp(`<script id="${id}">([\\s\\S]*?)<\\/script>`),
  );

  assert.ok(match, `Missing script #${id}`);
  return match[1];
}

function loadBrowserBarsModule(document) {
  const source = readFileSync(
    resolve(mobileRoot, "src/styles/themes/browser-bars.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };

  vm.runInNewContext(
    outputText,
    { document, module: mod, exports: mod.exports },
    { filename: "browser-bars.ts" },
  );

  return mod.exports;
}

test("RNW build clears Metro cache so app.config env changes enter dist", () => {
  const packageJson = JSON.parse(
    readFileSync(resolve(mobileRoot, "package.json"), "utf8"),
  );

  assert.match(packageJson.scripts["build:rnw"], /(^|\s)--clear(\s|$)/);
  assert.match(
    packageJson.scripts["build:rnw"],
    /node scripts\/write-rnw-cloudflare-files\.cjs/,
  );
});

test("RNW build defaults the embedded API origin to production", () => {
  const packageJson = JSON.parse(
    readFileSync(resolve(mobileRoot, "package.json"), "utf8"),
  );

  assert.match(
    packageJson.scripts["build:rnw"],
    /LIAORAN_CLOUD_URL=\$\{LIAORAN_CLOUD_URL:-https:\/\/liaoran\.com\}/,
  );
});

test("RNW deploy publishes the static dist directory to Cloudflare Pages", () => {
  const packageJson = JSON.parse(
    readFileSync(resolve(mobileRoot, "package.json"), "utf8"),
  );
  const wranglerConfig = JSON.parse(
    readFileSync(resolve(mobileRoot, "wrangler.jsonc"), "utf8"),
  );

  assert.equal(wranglerConfig.name, "liaoran-mobile");
  assert.equal(wranglerConfig.pages_build_output_dir, "./dist");
  assert.match(packageJson.scripts["deploy:rnw"], /(^|\s)build:rnw(\s|$)/);
  assert.match(packageJson.scripts["deploy:rnw"], /wrangler pages deploy/);
  assert.doesNotMatch(packageJson.scripts["deploy:rnw"], /--cwd/);
  assert.match(packageJson.scripts["deploy:rnw"], /(^|\s)\.\.\/mobile\/dist(\s|$)/);
  assert.match(packageJson.scripts["deploy:rnw"], /--project-name liaoran-mobile/);
});

test("workspace installs native optional packages for Linux and macOS dev hosts", () => {
  const workspace = readFileSync(
    resolve(mobileRoot, "../..", "pnpm-workspace.yaml"),
    "utf8",
  );

  assert.match(workspace, /supportedArchitectures:/);
  assert.match(workspace, /os:\s*[\s\S]*-\s*current[\s\S]*-\s*darwin[\s\S]*-\s*linux/);
  assert.match(workspace, /cpu:\s*[\s\S]*-\s*current[\s\S]*-\s*arm64[\s\S]*-\s*x64/);
});

test("RNW uses Expo SQLite web adapter instead of direct sqlite-wasm import", () => {
  const metroConfig = readFileSync(resolve(mobileRoot, "metro.config.js"), "utf8");

  assert.equal(
    existsSync(resolve(mobileRoot, "src/offline/sqlite-adapter.web.ts")),
    false,
  );
  assert.doesNotMatch(metroConfig, /sqlite-wasm|sqlite3-worker1|sqlite3\.wasm/);
  assert.match(metroConfig, /assetExts.*wasm|wasm.*assetExts/s);
});

test("RNW build writes Cloudflare Pages SPA fallback", () => {
  const outputDir = mkdtempSync(resolve(tmpdir(), "liaoran-rnw-dist-"));
  try {
    writeCloudflarePagesFiles(outputDir);
    assert.equal(
      readFileSync(resolve(outputDir, "_redirects"), "utf8"),
      "/* /index.html 200\n",
    );
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
});

test("RNW build writes cross-origin isolation headers for OPFS SQLite", () => {
  const outputDir = mkdtempSync(resolve(tmpdir(), "liaoran-rnw-dist-"));
  try {
    writeCloudflarePagesFiles(outputDir);
    assert.equal(
      readFileSync(resolve(outputDir, "_headers"), "utf8"),
      [
        "/*",
        "  Cross-Origin-Opener-Policy: same-origin",
        "  Cross-Origin-Embedder-Policy: require-corp",
        "",
      ].join("\n"),
    );
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
});

test("RNW build patches the SPA shell for browser bar theming", () => {
  const outputDir = mkdtempSync(resolve(tmpdir(), "liaoran-rnw-dist-"));
  try {
    writeFileSync(
      resolve(outputDir, "index.html"),
      [
        '<html lang="en">',
        "<head>",
        '<meta name="viewport" content="width=device-width" />',
        "</head>",
        "<body>",
        '<div id="root"></div>',
        "</body>",
        "</html>",
      ].join("\n"),
    );
    writeCloudflarePagesFiles(outputDir);
    writeCloudflarePagesFiles(outputDir);
    const html = readFileSync(resolve(outputDir, "index.html"), "utf8");

    assert.match(html, /name="theme-color" content="#ffffff"/);
    assert.match(html, /id="liaoran-theme-bars"/);
    assert.match(html, /--liaoran-app-background/);
    assert.match(html, /apple-mobile-web-app-status-bar-style/);
    assert.doesNotMatch(html, /id="liaoran-viewport"/);
    assert.equal((html.match(/id="liaoran-theme-bars"/g) ?? []).length, 1);
    assert.ok(
      html.indexOf('name="theme-color"') <
        html.indexOf('id="liaoran-theme-bars"'),
    );
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
});

test("RNW shell resolves the system theme before React loads", () => {
  const outputDir = mkdtempSync(resolve(tmpdir(), "liaoran-rnw-dist-"));
  try {
    writeFileSync(
      resolve(outputDir, "index.html"),
      [
        '<html lang="en">',
        "<head>",
        '<meta name="viewport" content="width=device-width" />',
        "</head>",
        "<body>",
        '<div id="root"></div>',
        "</body>",
        "</html>",
      ].join("\n"),
    );
    writeCloudflarePagesFiles(outputDir);
    const html = readFileSync(resolve(outputDir, "index.html"), "utf8");
    const script = extractScript(html, "liaoran-theme-bars");
    const { document, getMeta } = createBrowserChromeDocument();
    const localStorage = createLocalStorage([
      ["liaoran-mobile-theme", "system"],
    ]);

    vm.runInNewContext(
      script,
      {
        document,
        window: {
          localStorage,
          matchMedia: () => ({ matches: true }),
        },
      },
      { filename: "liaoran-theme-bars.js" },
    );

    assert.equal(getMeta("theme-color").content, "#0f1011");
    assert.equal(
      getMeta("apple-mobile-web-app-status-bar-style").content,
      "black-translucent",
    );
    assert.equal(document.documentElement.style.backgroundColor, "#0f1011");
    assert.equal(document.body.style.backgroundColor, "#0f1011");
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
});

test("RNW shell syncs browser bars from the stored Liaoran theme before React loads", () => {
  const outputDir = mkdtempSync(resolve(tmpdir(), "liaoran-rnw-dist-"));
  try {
    writeFileSync(
      resolve(outputDir, "index.html"),
      [
        '<html lang="en">',
        "<head>",
        '<meta name="viewport" content="width=device-width" />',
        "</head>",
        "<body>",
        '<div id="root"></div>',
        "</body>",
        "</html>",
      ].join("\n"),
    );
    writeCloudflarePagesFiles(outputDir);
    const html = readFileSync(resolve(outputDir, "index.html"), "utf8");
    const script = extractScript(html, "liaoran-theme-bars");
    const { document, getMeta } = createBrowserChromeDocument();
    const localStorage = createLocalStorage([["liaoran-mobile-theme", "forest"]]);

    vm.runInNewContext(
      script,
      { document, window: { localStorage } },
      { filename: "liaoran-theme-bars.js" },
    );

    assert.equal(getMeta("theme-color").content, "#f3f8f2");
    assert.equal(
      getMeta("apple-mobile-web-app-status-bar-style").content,
      "default",
    );
    assert.equal(document.documentElement.style.backgroundColor, "#f3f8f2");
    assert.equal(document.body.style.backgroundColor, "#f3f8f2");
    assert.equal(
      document.documentElement.style.values["--liaoran-app-background"],
      "#f3f8f2",
    );
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
});

test("RNW runtime syncs browser bars when the Liaoran theme changes", () => {
  const { document, getMeta } = createBrowserChromeDocument();
  const { syncBrowserBarsToTheme } = loadBrowserBarsModule(document);

  syncBrowserBarsToTheme({
    colors: { background: "#fbf6ec" },
    statusBarStyle: "dark",
  });
  assert.equal(getMeta("theme-color").content, "#fbf6ec");
  assert.equal(
    getMeta("apple-mobile-web-app-status-bar-style").content,
    "default",
  );
  assert.equal(document.documentElement.style.backgroundColor, "#fbf6ec");
  assert.equal(document.body.style.backgroundColor, "#fbf6ec");

  syncBrowserBarsToTheme({
    colors: { background: "#0f1011" },
    statusBarStyle: "light",
  });
  assert.equal(getMeta("theme-color").content, "#0f1011");
  assert.equal(
    getMeta("apple-mobile-web-app-status-bar-style").content,
    "black-translucent",
  );
  assert.equal(document.documentElement.style.backgroundColor, "#0f1011");
  assert.equal(document.body.style.backgroundColor, "#0f1011");
});

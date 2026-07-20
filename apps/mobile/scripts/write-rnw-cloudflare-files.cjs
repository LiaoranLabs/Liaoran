const {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} = require("node:fs");
const { resolve } = require("node:path");

const distDir = resolve(__dirname, "../dist");
const themeStorageKey = "liaoran-mobile-theme";
const defaultTheme = "daylight";
const legacyThemes = { dark: "midnight", light: "daylight" };
const browserBarThemes = {
  daylight: { background: "#ffffff", appleStatusBarStyle: "default" },
  midnight: {
    background: "#0f1011",
    appleStatusBarStyle: "black-translucent",
  },
  sepia: { background: "#fbf6ec", appleStatusBarStyle: "default" },
  forest: { background: "#f3f8f2", appleStatusBarStyle: "default" },
};
const appBackground = browserBarThemes[defaultTheme].background;
const appAppleStatusBarStyle =
  browserBarThemes[defaultTheme].appleStatusBarStyle;
const browserBarsScript = `
<script id="liaoran-theme-bars">
(() => {
  const key = ${JSON.stringify(themeStorageKey)};
  const fallback = ${JSON.stringify(defaultTheme)};
  const legacy = ${JSON.stringify(legacyThemes)};
  const themes = ${JSON.stringify(browserBarThemes)};

  function upsertMeta(name, content) {
    let meta = document.querySelector(\`meta[name="\${name}"]\`);

    if (!meta) {
      meta = document.createElement("meta");
      meta.name = name;
      document.head.appendChild(meta);
    }

    meta.content = content;
  }

  function selectedThemeName() {
    try {
      let selected = window.localStorage.getItem(key);
      const migrated = legacy[selected];

      if (migrated) {
        selected = migrated;
        window.localStorage.setItem(key, migrated);
      }

      if (!selected || selected === "system" || !themes[selected]) {
        return systemThemeName();
      }

      return selected;
    } catch {
      return systemThemeName();
    }
  }

  function systemThemeName() {
    try {
      return window.matchMedia?.("(prefers-color-scheme: dark)").matches
        ? "midnight"
        : "daylight";
    } catch {
      return fallback;
    }
  }

  function applyTheme(theme) {
    const background = theme.background;
    const applyBodyBackground = () => {
      if (document.body) document.body.style.backgroundColor = background;
    };

    document.documentElement.style.setProperty(
      "--liaoran-app-background",
      background,
    );
    document.documentElement.style.backgroundColor = background;
    applyBodyBackground();

    if (!document.body) {
      document.addEventListener("DOMContentLoaded", applyBodyBackground, {
        once: true,
      });
    }

    upsertMeta("theme-color", background);
    upsertMeta(
      "apple-mobile-web-app-status-bar-style",
      theme.appleStatusBarStyle,
    );
  }

  applyTheme(themes[selectedThemeName()] ?? themes[fallback]);
})();
</script>`;

function upsertHeadTag(html, marker, tag) {
  if (html.includes(marker)) return html;
  return html.replace("</head>", `  ${tag}\n</head>`);
}

function patchIndexHtml(outputDir) {
  const indexPath = resolve(outputDir, "index.html");
  if (!existsSync(indexPath)) return;
  let html = readFileSync(indexPath, "utf8");

  // Home-screen installs should always run chrome-less, regardless of
  // which tab the user saved from. iOS 17+ defaults to standalone, but
  // older iOS and Android Chrome still key off these metas.
  html = upsertHeadTag(
    html,
    'name="mobile-web-app-capable"',
    '<meta name="mobile-web-app-capable" content="yes" />',
  );
  html = upsertHeadTag(
    html,
    'name="apple-mobile-web-app-capable"',
    '<meta name="apple-mobile-web-app-capable" content="yes" />',
  );
  html = upsertHeadTag(
    html,
    'name="theme-color"',
    `<meta name="theme-color" content="${appBackground}" />`,
  );
  html = upsertHeadTag(
    html,
    'name="apple-mobile-web-app-status-bar-style"',
    [
      '<meta name="apple-mobile-web-app-status-bar-style"',
      `content="${appAppleStatusBarStyle}" />`,
    ].join(" "),
  );
  // Home-screen icon: iOS reads apple-touch-icon, Android Chrome reads
  // the manifest icons. Without these the bookmark gets a letter tile.
  html = upsertHeadTag(
    html,
    'rel="apple-touch-icon"',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
  );
  html = upsertHeadTag(
    html,
    'rel="manifest"',
    '<link rel="manifest" href="/manifest.webmanifest" />',
  );
  html = upsertHeadTag(html, 'id="liaoran-theme-bars"', browserBarsScript);
  writeFileSync(indexPath, html);
}

function writeWebAppAssets(outputDir) {
  const iconSource = resolve(__dirname, "../assets/icon.png");
  if (existsSync(iconSource)) {
    copyFileSync(iconSource, resolve(outputDir, "apple-touch-icon.png"));
  }
  writeFileSync(
    resolve(outputDir, "manifest.webmanifest"),
    JSON.stringify(
      {
        name: "了然 Liaoran",
        short_name: "了然",
        start_url: "/",
        // Every same-origin path is in-app: without an explicit scope,
        // iOS treats the saved page as the only in-scope URL and shows
        // the URL bar as soon as the user switches tabs.
        scope: "/",
        display: "standalone",
        background_color: appBackground,
        theme_color: appBackground,
        icons: [
          {
            src: "/apple-touch-icon.png",
            sizes: "1024x1024",
            type: "image/png",
            purpose: "any",
          },
        ],
      },
      null,
      2,
    ),
  );
}

function writeCloudflarePagesFiles(outputDir = distDir) {
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(
    resolve(outputDir, "_redirects"),
    [
      "/login https://liaoran.com/login 302",
      "/login/ https://liaoran.com/login 302",
      "/* /index.html 200",
      "",
    ].join("\n"),
  );
  writeFileSync(
    resolve(outputDir, "_headers"),
    [
      "/*",
      "  Cross-Origin-Opener-Policy: same-origin",
      "  Cross-Origin-Embedder-Policy: require-corp",
      "",
    ].join("\n"),
  );
  writeWebAppAssets(outputDir);
  patchIndexHtml(outputDir);
}

if (require.main === module) {
  writeCloudflarePagesFiles();
}

module.exports = { writeCloudflarePagesFiles };

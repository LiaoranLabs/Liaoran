const {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} = require("node:fs");
const { resolve } = require("node:path");

const distDir = resolve(__dirname, "../dist");
const themeStorageKey = "liaoran-mobile-theme";
const defaultTheme = "midnight";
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
const viewportContent =
  [
    "width=device-width",
    "initial-scale=1",
    "maximum-scale=1",
    "shrink-to-fit=no",
    "viewport-fit=cover",
  ].join(", ");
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

      if (selected === "system") {
        selected = fallback;
        window.localStorage.setItem(key, fallback);
      }

      return themes[selected] ? selected : fallback;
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
const viewportStyle = `
<style id="liaoran-viewport">
html,
body,
#root {
  min-height: 100%;
  min-height: 100dvh;
  background: var(--liaoran-app-background, ${appBackground});
}
body {
  margin: 0;
  overscroll-behavior: none;
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
}
#root {
  isolation: isolate;
}
input,
textarea,
select {
  font-size: 16px !important;
}
</style>`;

function upsertHeadTag(html, marker, tag) {
  if (html.includes(marker)) return html;
  return html.replace("</head>", `  ${tag}\n</head>`);
}

function patchIndexHtml(outputDir) {
  const indexPath = resolve(outputDir, "index.html");
  if (!existsSync(indexPath)) return;
  let html = readFileSync(indexPath, "utf8");
  html = html.replace(
    /<meta name="viewport" content="[^"]*" \/>/,
    `<meta name="viewport" content="${viewportContent}" />`,
  );
  html = html.replace(
    '<html lang="en">',
    `<html lang="en" style="background-color:${appBackground}">`,
  );
  html = html.replace(
    "<body>",
    `<body style="background-color:${appBackground}">`,
  );
  html = upsertHeadTag(
    html,
    'name="theme-color"',
    `<meta name="theme-color" content="${appBackground}" />`,
  );
  html = upsertHeadTag(
    html,
    'name="apple-mobile-web-app-capable"',
    '<meta name="apple-mobile-web-app-capable" content="yes" />',
  );
  html = upsertHeadTag(
    html,
    'name="apple-mobile-web-app-status-bar-style"',
    [
      '<meta name="apple-mobile-web-app-status-bar-style"',
      `content="${appAppleStatusBarStyle}" />`,
    ].join(" "),
  );
  html = upsertHeadTag(html, 'id="liaoran-theme-bars"', browserBarsScript);
  html = upsertHeadTag(html, 'id="liaoran-viewport"', viewportStyle);
  writeFileSync(indexPath, html);
}

function writeCloudflarePagesFiles(outputDir = distDir) {
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(resolve(outputDir, "_redirects"), "/* /index.html 200\n");
  patchIndexHtml(outputDir);
}

if (require.main === module) {
  writeCloudflarePagesFiles();
}

module.exports = { writeCloudflarePagesFiles };

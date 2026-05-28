const {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} = require("node:fs");
const { resolve } = require("node:path");

const distDir = resolve(__dirname, "../dist");
const appBackground = "#0f1011";
const viewportContent =
  [
    "width=device-width",
    "initial-scale=1",
    "maximum-scale=1",
    "shrink-to-fit=no",
    "viewport-fit=cover",
  ].join(", ");
const viewportStyle = `
<style id="liaoran-viewport">
html,
body,
#root {
  min-height: 100%;
  min-height: 100dvh;
  background: ${appBackground};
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
      'content="black-translucent" />',
    ].join(" "),
  );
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

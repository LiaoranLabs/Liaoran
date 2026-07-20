import type { Theme } from "./colors";

const THEME_BACKGROUND_PROPERTY = "--liaoran-app-background";
const THEME_COLOR_META = "theme-color";
const APPLE_STATUS_BAR_META = "apple-mobile-web-app-status-bar-style";

type BrowserBarTheme = Pick<Theme, "colors" | "statusBarStyle">;

export function syncBrowserBarsToTheme(theme: BrowserBarTheme) {
  if (typeof document === "undefined") return;

  // Home-screen installs must run chrome-less no matter which page the
  // user saves from or which build path served the HTML. The dev server
  // (web.output "single" ignores +html.tsx) serves a bare shell, so the
  // capable metas AND the manifest/touch-icon links are upserted into
  // the live DOM — Safari reads the current document when adding to
  // the home screen.
  upsertMetaContent("mobile-web-app-capable", "yes");
  upsertMetaContent("apple-mobile-web-app-capable", "yes");
  upsertHeadLink("manifest", "/manifest.webmanifest");
  upsertHeadLink("apple-touch-icon", "/apple-touch-icon.png");

  const background = theme.colors.background;

  document.documentElement.style.setProperty(
    THEME_BACKGROUND_PROPERTY,
    background,
  );
  document.documentElement.style.backgroundColor = background;

  if (document.body) {
    document.body.style.backgroundColor = background;
  }

  upsertMetaContent(THEME_COLOR_META, background);
  upsertMetaContent(
    APPLE_STATUS_BAR_META,
    getAppleMobileWebAppStatusBarStyle(theme.statusBarStyle),
  );
}

export function getAppleMobileWebAppStatusBarStyle(
  statusBarStyle: Theme["statusBarStyle"],
) {
  return statusBarStyle === "light" ? "black-translucent" : "default";
}

function upsertHeadLink(rel: string, href: string) {
  let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);

  if (!link) {
    link = document.createElement("link");
    link.rel = rel;
    document.head.appendChild(link);
  }

  link.href = href;
}

function upsertMetaContent(name: string, content: string) {
  let meta = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);

  if (!meta) {
    meta = document.createElement("meta");
    meta.name = name;
    document.head.appendChild(meta);
  }

  meta.content = content;
}

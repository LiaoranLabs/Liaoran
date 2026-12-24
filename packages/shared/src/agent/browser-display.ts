import {
  translate,
  type Locale,
  type TranslationKey,
} from "../locales/index.ts";
import { browserOperation } from "./code-activity.ts";
import type { ToolDisplay, ToolInput, ToolItem } from "./tool-display.ts";
import {
  parseBrowserResult,
  parseToolEnvelope,
  parseToolObject,
} from "./tool-results.ts";

export interface BrowserDetail {
  kind: "browser";
  page?: ToolItem;
  text: string;
  note?: string;
  items: ToolItem[];
  screenshot?: string;
  technical: { code: string; result?: string };
}

const ACTIONS = new Map<string, TranslationKey>([
  ["Target.createTarget", "terminal.tool.openPage"],
  ["Page.navigate", "terminal.tool.openPage"],
  ["Page.reload", "terminal.tool.reloadPage"],
  ["Runtime.evaluate", "terminal.tool.fetch"],
  ["Page.captureScreenshot", "terminal.tool.screenshot"],
  ["Target.getTargets", "terminal.tool.listTabs"],
  ["Target.attachToTarget", "terminal.tool.switchTab"],
  ["Target.closeTarget", "terminal.tool.closeTab"],
  ["Input.dispatchMouseEvent", "terminal.tool.interact"],
  ["Input.dispatchKeyEvent", "terminal.tool.interact"],
  ["Input.insertText", "terminal.tool.fillField"],
]);

const LOAD_ERRORS = new Map<string, TranslationKey>([
  ["ERR_CONNECTION_RESET", "terminal.tool.connectionReset"],
  ["ERR_CONNECTION_REFUSED", "terminal.tool.connectionRefused"],
  ["ERR_NAME_NOT_RESOLVED", "terminal.tool.siteNotFound"],
  ["ERR_TIMED_OUT", "terminal.tool.pageTimeout"],
  ["ERR_CONNECTION_TIMED_OUT", "terminal.tool.pageTimeout"],
]);

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function label(value: unknown) {
  const line = text(value).split(/\r?\n/, 1)[0];
  return /:\/\/|browser\.cdp|=>|^[{\[]/.test(line) ? "" : line.slice(0, 160);
}

function browserAction(method: string, code: string): TranslationKey {
  if (method === "Runtime.evaluate" || method === "Input.dispatchMouseEvent") {
    const source = code.slice(0, 16_384);
    if (/\.scroll(?:To|By|IntoView)?\s*\(|\bmouseWheel\b/.test(source))
      return "terminal.tool.scroll";
    if (/\.click\s*\(\s*\)|\bmousePressed\b/.test(source))
      return "terminal.tool.click";
  }
  return ACTIONS.get(method) ?? "terminal.tool.browser";
}

function webUrl(value: unknown, base?: string) {
  if (typeof value !== "string" || !value.trim()) return;
  try {
    const url = new URL(value, base);
    if (url.protocol === "http:" || url.protocol === "https:") return url;
  } catch {
    return;
  }
}

function address(url: URL) {
  return url.host + (url.pathname === "/" ? "" : url.pathname);
}

function link(url?: URL) {
  if (url && !url.username && !url.password)
    return { kind: "url" as const, value: url.href };
}

function browserItems(value: unknown, base?: string): ToolItem[] {
  const page = parseToolObject(value);
  const entries = [
    value,
    page?.targetInfos,
    page?.links,
    page?.results,
    page?.items,
    page?.headings,
  ].find(Array.isArray);
  if (!entries) return [];
  const items = new Map<string, ToolItem>();
  for (const entry of entries) {
    const row = parseToolObject(entry);
    if (row?.targetId && row.type !== "page") continue;
    const href = row?.url ?? row?.href;
    const url = webUrl(href, base);
    if (href && !url) continue;
    const name = label(
      row?.title ?? row?.label ?? row?.text ?? row?.name ?? entry,
    );
    const title = name || (url && address(url));
    if (!title) continue;
    items.set(url?.href ?? title, {
      label: title,
      target: link(url),
      detail: label(row?.snippet ?? row?.description) || undefined,
    });
  }
  return [...items.values()];
}

function screenshotUrl(page: Record<string, unknown> | null) {
  if (page?.type !== "browser_screenshot" || typeof page.data !== "string")
    return;
  const mime = text(page.mediaType);
  if (
    !/^image\/(png|jpeg|webp)$/.test(mime) ||
    page.data.length > 1_000_000 ||
    !/^[a-zA-Z0-9+/]+={0,2}$/.test(page.data)
  )
    return;
  return `data:${mime};base64,${page.data}`;
}

function pageText(value: unknown) {
  const page = parseToolObject(value);
  const content = [
    page?.text,
    page?.innerText,
    page?.bodyText,
    page?.textContent,
    page?.summary,
    page?.content,
    page?.body,
    page?.description,
    value,
  ]
    .map(text)
    .find(Boolean);
  if (
    !content ||
    /^(?:<\/?[!a-z]|data:|https?:\/\/\S+$|async\s*\(|[{\[]|[a-z0-9+/]{256})/i.test(
      content,
    )
  )
    return "";
  return content
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

export function browserOutputText(result: string) {
  const data = parseToolObject(result);
  return data ? JSON.stringify(data, null, 2) : result;
}

export function buildBrowserDisplay(
  input: ToolInput,
  locale: Locale,
): ToolDisplay {
  const { args, result, status } = input;
  const code = text(args.code) || text(args.value);
  const operation = browserOperation(code);
  const output = parseToolObject(result);
  const envelope = parseToolEnvelope(output);
  const browser = parseBrowserResult(
    envelope ? envelope.data : (output ?? { result }),
  );
  const failed = status === "error" || envelope?.ok === false || browser.failed;
  const url = webUrl(browser.url) ?? webUrl(operation.url) ?? webUrl(args.url);
  const target = link(url);
  const title = label(browser.title);
  const pageTitle = title === url?.host ? "" : title;
  const location = url ? address(url) : "";
  const screenshot = failed
    ? undefined
    : screenshotUrl(parseToolObject(browser.value));
  const items = failed ? [] : browserItems(browser.value, target?.value);
  const content = failed || screenshot ? "" : pageText(browser.value);
  const titleKey = screenshot
    ? "terminal.tool.screenshot"
    : browserAction(operation.method, code);
  const purpose = label(args.title) || label(args.description);
  const summary = pageTitle
    ? [pageTitle, url?.host].filter(Boolean).join(" · ")
    : location || items[0]?.label || label(content);
  let error: string | undefined;
  if (browser.loadFailed) {
    error = translate(
      locale,
      LOAD_ERRORS.get(browser.errorCode ?? "") ??
        "terminal.tool.pageLoadFailed",
    );
  } else if (failed) {
    const cause = browser.error ?? envelope?.error?.message ?? result ?? "";
    error = translate(
      locale,
      /timed? out|timeout/i.test(cause)
        ? "terminal.tool.pageTimeout"
        : "terminal.tool.browserFailed",
    );
  }
  const detail: BrowserDetail = {
    kind: "browser",
    page:
      location || pageTitle
        ? {
            label: pageTitle || location,
            detail: pageTitle ? location : undefined,
            target,
          }
        : undefined,
    text: content,
    items,
    screenshot,
    technical: { code, result },
  };
  if (!failed && !content && !items.length && !screenshot && !pageTitle) {
    detail.note = translate(
      locale,
      status === "running"
        ? "terminal.tool.waitingForBrowser"
        : "terminal.tool.noPageContent",
    );
  }
  return {
    kind: "web",
    titleKey,
    title: purpose || translate(locale, titleKey),
    summary,
    status: failed ? "error" : status,
    target,
    error,
    planGate: null,
    details: code || result || detail.page ? [detail] : [],
  };
}

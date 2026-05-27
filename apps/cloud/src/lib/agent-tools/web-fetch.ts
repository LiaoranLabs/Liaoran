/**
 * web_fetch — pull a URL and return its body as markdown for the
 * agent to read. Pairs with `web_search`: search returns snippets +
 * URLs, fetch pulls the actual content of a chosen result.
 *
 * Backend: plain `fetch()` + a small HTML-to-text pass (drops
 * script/style/nav noise, decodes a handful of common entities,
 * collapses whitespace). No external service or secret required.
 *
 * Limitations:
 * - JS-rendered SPAs land as near-empty shells. Same for paywalled
 *   pages or anything behind login.
 * - Body is capped at MAX_BODY_CHARS so a single fetch can't blow
 *   out the inference context.
 * - 10-second timeout via AbortController — slow sites fail fast
 *   rather than hanging the agent turn.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import type { ToolDeps } from "./types";

const MAX_BODY_CHARS = 15_000;
const FETCH_TIMEOUT_MS = 10_000;

const Parameters = Type.Object({
  url: Type.String({
    description:
      "Absolute http(s) URL to fetch. Returns the page body as markdown-flavored text. JS-heavy SPAs may return mostly-empty content.",
  }),
});
type Args = Static<typeof Parameters>;

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) =>
      String.fromCodePoint(Number.parseInt(h, 16)),
    );
}

function htmlToText(html: string): string {
  // Drop entire script/style/noscript blocks (including their content).
  let out = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  // Pull a `<title>` if present so it leads the output.
  const titleMatch = out.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]).trim() : "";

  // Treat block-level tags as paragraph breaks; <br> as newline.
  out = out
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(
      /<\/(p|div|section|article|li|h[1-6]|tr|td|th|blockquote|pre)>/gi,
      "\n\n",
    )
    .replace(/<li\b[^>]*>/gi, "- ")
    .replace(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)");

  // Drop every remaining tag.
  out = out.replace(/<[^>]+>/g, "");

  // Decode entities + tidy whitespace.
  out = decodeEntities(out);
  out = out.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

  return title ? `# ${title}\n\n${out}` : out;
}

export function createWebFetchTool(_deps: ToolDeps) {
  return tool({
    description:
      "Fetch an http(s) URL and return its body as markdown-flavored text. Pair with web_search: search to find the URL, fetch to read it. Body is capped at ~15k chars; JS-heavy SPAs may return mostly empty content.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      let parsed: URL;
      try {
        parsed = new URL(args.url);
      } catch {
        return `web_fetch: invalid URL "${args.url}".`;
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return `web_fetch: only http(s) URLs are allowed (got "${parsed.protocol}").`;
      }

      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        FETCH_TIMEOUT_MS,
      );

      let response: Response;
      try {
        response = await fetch(parsed.toString(), {
          signal: controller.signal,
          headers: {
            // Generic UA so sites that block obvious bots still return
            // content. No claim to be a real browser fingerprint.
            "User-Agent": "LiaoranAgent/1.0 (+web_fetch)",
            Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          },
          redirect: "follow",
        });
      } catch (err) {
        clearTimeout(timeout);
        const message =
          err instanceof Error && err.name === "AbortError"
            ? `web_fetch: ${parsed.host} took longer than ${FETCH_TIMEOUT_MS}ms.`
            : `web_fetch failed: ${err instanceof Error ? err.message : String(err)}`;
        return message;
      }
      if (!response.ok) {
        clearTimeout(timeout);
        return `web_fetch: ${parsed.toString()} returned HTTP ${response.status}.`;
      }

      const contentType = response.headers.get("content-type") ?? "";
      // Keep the timeout armed through the body read: clearing it the
      // moment headers arrive lets a server that dribbles the body hang
      // the agent turn far past FETCH_TIMEOUT_MS.
      let raw: string;
      try {
        raw = await response.text();
      } catch (err) {
        clearTimeout(timeout);
        return err instanceof Error && err.name === "AbortError"
          ? `web_fetch: ${parsed.host} took longer than ${FETCH_TIMEOUT_MS}ms.`
          : `web_fetch failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      clearTimeout(timeout);

      let body: string;
      if (contentType.includes("text/html")) {
        body = htmlToText(raw);
      } else if (
        contentType.includes("application/json") ||
        contentType.includes("text/plain") ||
        contentType.includes("text/markdown")
      ) {
        body = raw.trim();
      } else {
        // Unknown content type — try HTML stripping anyway; if there
        // are no tags it's effectively a passthrough.
        body = htmlToText(raw);
      }

      if (body.length > MAX_BODY_CHARS) {
        body = `${body.slice(0, MAX_BODY_CHARS)}\n\n…[truncated, ${body.length - MAX_BODY_CHARS} more chars]`;
      }

      return [`Source: ${parsed.toString()}`, "", body].join("\n");
    },
  });
}

/**
 * web_search — public-web search via the Brave Search API. Returns
 * the top results formatted as markdown for the LLM to read inline.
 *
 * Backend: https://api.search.brave.com/res/v1/web/search
 * Auth: `BRAVE_SEARCH_API_KEY` server secret (X-Subscription-Token).
 * Without the secret the tool returns a "not configured" message
 * instead of throwing, so the rest of the agent run keeps moving.
 */
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { toolText, toolErr } from "@liaoran/shared/agent/tool-results";
import { typeboxSchema } from "./schema";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  query: Type.String({
    description:
      "Natural-language search query. Brave is a general web search engine — phrase the query like you'd type it into a search box.",
  }),
  count: Type.Optional(
    Type.Number({
      description: "Max results to return (1–20). Defaults to 5.",
      minimum: 1,
      maximum: 20,
    }),
  ),
});

interface BraveWebResult {
  title?: string;
  url?: string;
  description?: string;
  age?: string;
}

interface BraveSearchResponse {
  web?: {
    results?: BraveWebResult[];
  };
}

export function createWebSearchTool(deps: ToolDeps) {
  return tool({
    description:
      "Search the public web via Brave Search and read back the top result titles, URLs, and snippets. Use when you need facts, documentation, or current information that isn't on the user's task or in their workspace. Returns up to 20 results per call.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      const apiKey = deps.braveSearchApiKey;
      if (!apiKey) {
        return toolErr(
          "not_configured",
          "web_search is not configured. Set the BRAVE_SEARCH_API_KEY secret on the deploy (`wrangler secret put BRAVE_SEARCH_API_KEY`).",
        );
      }

      const count = Math.min(Math.max(args.count ?? 5, 1), 20);
      const url = new URL("https://api.search.brave.com/res/v1/web/search");
      url.searchParams.set("q", args.query);
      url.searchParams.set("count", String(count));

      let response: Response;
      try {
        response = await fetch(url.toString(), {
          headers: {
            Accept: "application/json",
            "X-Subscription-Token": apiKey,
          },
        });
      } catch (err) {
        return toolErr(
          "upstream_error",
          `web_search call failed. ${err instanceof Error ? err.message : String(err)}`,
          true,
        );
      }

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        return toolErr(
          "http_error",
          `web_search returned HTTP ${response.status}. ${body.slice(0, 500)}`,
          true,
        );
      }

      const data = (await response.json()) as BraveSearchResponse;
      const results = (data.web?.results ?? []).slice(0, count);

      if (results.length === 0) {
        return toolText(`# web_search "${args.query}"\n\n(no matches)`);
      }

      const lines: string[] = [`# web_search "${args.query}"`, ""];
      results.forEach((r, i) => {
        const title = r.title?.trim() || r.url?.trim() || "(untitled)";
        lines.push(`${i + 1}. ${title}`);
        if (r.url) lines.push(r.url);
        if (r.age) lines.push(`_${r.age}_`);
        const desc = (r.description ?? "").trim();
        if (desc) {
          lines.push(desc.length > 500 ? `${desc.slice(0, 500)}…` : desc);
        }
        lines.push("");
      });

      return toolText(lines.join("\n").trimEnd());
    },
  });
}

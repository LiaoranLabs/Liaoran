import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { WebSearchError } from "agents/websearch";
import { toolText, toolErr } from "@liaoran/shared/agent/tool-results";
import { asBillingLimitError } from "../billing/errors";
import { typeboxSchema } from "./schema";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  query: Type.String({
    description:
      "Natural-language search query for the public web.",
    minLength: 1,
    maxLength: 1024,
  }),
  count: Type.Optional(
    Type.Integer({
      description: "Max results to return (1–10). Defaults to 5.",
      minimum: 1,
      maximum: 10,
    }),
  ),
});

export function createWebSearchTool(deps: ToolDeps) {
  return tool({
    description:
      "Search the public web and read back the top result titles, URLs, and snippets. Use when you need facts, documentation, or current information that isn't on the user's task or in their workspace. Returns up to 10 results per call. Use fetch_url to read a result's page.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args, options) => {
      if (!deps.webSearch) {
        return toolErr(
          "not_configured",
          "Web search is unavailable. Continue without search.",
        );
      }

      const count = args.count ?? 5;
      const timeout = AbortSignal.timeout(30_000);
      const signal = options.abortSignal
        ? AbortSignal.any([options.abortSignal, timeout])
        : timeout;
      let data;
      try {
        data = await deps.webSearch.search(
          { query: args.query, limit: count },
          { signal },
        );
      } catch (err) {
        if (asBillingLimitError(err)) throw err;
        return toolErr(
          err instanceof WebSearchError ? err.code : "upstream_error",
          timeout.aborted
            ? "Web search timed out. Continue without search or try a different query."
            : `Web search failed. ${err instanceof Error ? err.message : "Try again later."}`,
          err instanceof WebSearchError ? err.retryable : true,
        );
      }

      const results = data.items.slice(0, count);

      if (results.length === 0) {
        return toolText(`# web_search "${args.query}"\n\n(no matches)`);
      }

      const lines: string[] = [`# web_search "${args.query}"`, ""];
      results.forEach((r, i) => {
        const title = r.title?.trim() || r.url?.trim() || "(untitled)";
        lines.push(`${i + 1}. ${title}`);
        if (r.url) lines.push(r.url);
        if (r.lastModifiedDate) lines.push(`_${r.lastModifiedDate}_`);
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

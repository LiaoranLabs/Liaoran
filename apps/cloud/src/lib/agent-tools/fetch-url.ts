/**
 * fetch_url — our wrapper around Think's fetch tool, registered and
 * managed like every other cloud tool.
 *
 * Think's execute is kept untouched (SSRF guards — localhost /
 * *.internal / IP-literal hosts refused —, hard download cap,
 * markdown-first Accept header, redirect policy). The one thing we
 * pin is the model-output contract: persisted tool outputs are fed
 * back through the tool's own `toModelOutput` on every later turn's
 * transcript conversion — including outputs the tool never produced,
 * like a legacy plan-gate block reason string substituted as the result.
 * Think's fetch `toModelOutput` assumes its own output shape (reads
 * `.ok` / `.message`), so a bare string yields `{type: "error-text",
 * value: undefined}`, streamText's ModelMessage schema validation
 * throws "Invalid prompt: The messages do not match the
 * ModelMessage[] schema.", and the run is permanently bricked. The
 * wrapper prepends one rule, the same convention as gtdToModelOutput:
 * strings pass through as plain text.
 *
 * Only `workspace` is consumed from the deps, so the parent agent can
 * also build this tool in `getTools()` (before per-turn deps exist) —
 * required because the transcript conversion runs with the
 * pre-beforeTurn toolset and must see OUR toModelOutput.
 */
import type { CreateFetchToolsOptions } from "@cloudflare/think";
import { createFetchTools } from "@cloudflare/think/tools/fetch";
import type { Tool } from "ai";
import { toolErr, toolOk } from "@liaoran/shared/agent/tool-results";
import type { ToolDeps } from "./types";

type ToModelOutput = NonNullable<Tool["toModelOutput"]>;

export function createFetchUrlTool(deps: Pick<ToolDeps, "workspace">): Tool {
  const base = createFetchTools({
    // The open http(s) allowlist preserves the reach of the old
    // hand-rolled web_fetch; caps mirror it too.
    allowlist: ["https://**", "http://**"],
    maxModelChars: 15_000,
    timeoutMs: 10_000,
    workspace: deps.workspace as CreateFetchToolsOptions["workspace"],
  });
  const fetchUrl = base.fetch_url;
  if (!fetchUrl) {
    throw new Error(
      "createFetchTools returned no fetch_url tool — allowlist config broke",
    );
  }
  // Envelope-wrap the result like the rest of the tool family; Think's
  // execute (SSRF guards, download cap, redirect policy) stays untouched.
  const baseExecute = fetchUrl.execute;
  // toModelOutput serializes our envelope to JSON for the model, and
  // passes legacy plan-gate block strings (substituted for a result the
  // tool never produced) through as plain text — the transcript-conversion
  // hazard the old string-tolerant wrapper existed to dodge.
  const toModelOutput: ToModelOutput = (args) =>
    typeof args.output === "string"
      ? { type: "text", value: args.output }
      : { type: "text", value: JSON.stringify(args.output) };
  return {
    ...fetchUrl,
    toModelOutput,
    execute: baseExecute
      ? ((async (a, o) => {
          try {
            const out = await baseExecute(a, o);
            // Think's fetch result already carries its own ok/code/
            // message; map it onto the envelope instead of double-
            // wrapping (a fetch failure must be ok:false, not a nested
            // ok:false under ok:true).
            if (out && typeof out === "object" && "ok" in out) {
              const r = out as { ok?: unknown; code?: unknown; message?: unknown };
              if (r.ok === false) {
                return toolErr(
                  typeof r.code === "string" ? r.code : "fetch_failed",
                  typeof r.message === "string" ? r.message : "fetch failed",
                  true,
                );
              }
              const { ok: _ok, ...rest } = out as Record<string, unknown>;
              return toolOk(rest);
            }
            return toolOk(out);
          } catch (e) {
            return toolErr(
              "fetch_failed",
              e instanceof Error ? e.message : String(e),
              true,
            );
          }
        }) as Tool["execute"])
      : fetchUrl.execute,
  } as Tool;
}

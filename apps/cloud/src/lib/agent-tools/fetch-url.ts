import type { CreateFetchToolsOptions } from "@cloudflare/think";
import { createFetchTools } from "@cloudflare/think/tools/fetch";
import type { Tool } from "ai";
import { toolErr, toolOk } from "@liaoran/shared/agent/tool-results";
import type { ToolDeps } from "./types";

type ToModelOutput = NonNullable<Tool["toModelOutput"]>;

export function createFetchUrlTool(deps: Pick<ToolDeps, "workspace">): Tool {
  const base = createFetchTools({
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

  const baseExecute = fetchUrl.execute;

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

            if (out && typeof out === "object" && "ok" in out) {
              const r = out as {
                ok?: unknown;
                code?: unknown;
                message?: unknown;
              };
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

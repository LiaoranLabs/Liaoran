
import { createExecuteTool } from "@cloudflare/think/tools/execute";
import type { Tool } from "ai";
import { toolErr, toolOk } from "@liaoran/shared/agent/tool-results";
import type { ToolDeps } from "./types";

export function createExecuteCodeTool(deps: ToolDeps): Tool | null {
  if (!deps.codemode) return null;






  const base = createExecuteTool(deps.codemode.host, {
    tools: deps.codemode.sandboxTools,
    name: "execute_code",
  }) as Tool;




  const baseExecute = base.execute;
  if (!baseExecute) return base;
  return {
    ...base,
    execute: (async (args, opts) => {
      try {
        const out = await baseExecute(args, opts);


        if (
          out &&
          typeof out === "object" &&
          (out as { status?: unknown }).status === "error"
        ) {
          const e = out as { error?: unknown };
          return toolErr(
            "execute_code_failed",
            typeof e.error === "string" ? e.error : "code execution failed",
          );
        }
        return toolOk(out);
      } catch (e) {
        return toolErr(
          "execute_code_failed",
          e instanceof Error ? e.message : String(e),
        );
      }
    }) as Tool["execute"],
  };
}

/**
 * execute_code — Think's codemode execute tool, registered like every
 * other cloud tool.
 *
 * The construction inputs it needs beyond the common deps — the
 * hosting agent and the per-turn sandbox tool set — ride in
 * `deps.codemode`; without them the builder returns null and
 * buildToolSet skips the tool (no LOADER binding, sub-agents).
 *
 * No `toModelOutput` on this tool in think 0.12.1 — if an upgrade
 * adds one, re-check it against plan-gate block strings (see the
 * transcript-poisoning note in fetch-url.ts).
 */
import { createExecuteTool } from "@cloudflare/think/tools/execute";
import type { Tool } from "ai";
import { toolErr, toolOk } from "@liaoran/shared/agent/tool-results";
import type { ToolDeps } from "./types";

export function createExecuteCodeTool(deps: ToolDeps): Tool | null {
  if (!deps.codemode) return null;
  // No argument guard here: codemode's ToolSetConnector runs each
  // tool's inputSchema through asSchema().validate before execute
  // (throwing a catchable error into the sandbox JS), and
  // typeboxSchema's validate normalizes a missing argument to {}.
  // Validation lives at the schema layer, shared with the direct
  // AI-SDK path.
  const base = createExecuteTool(deps.codemode.host, {
    tools: deps.codemode.sandboxTools,
    name: "execute_code",
  }) as Tool;
  // Envelope-wrap the result like the rest of the tool family. No
  // toModelOutput (there wasn't one): the AI SDK default serializes the
  // envelope to JSON for the model, and passes plan-gate block strings
  // through unchanged.
  const baseExecute = base.execute;
  if (!baseExecute) return base;
  return {
    ...base,
    execute: (async (args, opts) => {
      try {
        const out = await baseExecute(args, opts);
        // Codemode reports failures as { status: "error", error }; map
        // that to a structured envelope error rather than ok:true.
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

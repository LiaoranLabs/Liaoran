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
import type { Tool, ToolSet } from "ai";
import type { ToolDeps } from "./types";

// Sandbox JS may invoke `tools.foo()` with no argument; codemode's
// ToolSetConnector passes that `undefined` straight into the tool's
// execute, which our builders dereference (`args.includeArchived` in
// projects_list threw a TypeError this way). The direct AI-SDK path
// always delivers schema-validated args, so `{}` here is only ever
// substituting for "called with nothing".
function tolerateMissingArgs(tools: ToolSet): ToolSet {
  const out: ToolSet = {};
  for (const [name, t] of Object.entries(tools)) {
    const execute = t.execute;
    out[name] = execute
      ? { ...t, execute: (input, options) => execute(input ?? {}, options) }
      : t;
  }
  return out;
}

export function createExecuteCodeTool(deps: ToolDeps): Tool | null {
  if (!deps.codemode) return null;
  return createExecuteTool(deps.codemode.host, {
    tools: tolerateMissingArgs(deps.codemode.sandboxTools),
    name: "execute_code",
  }) as Tool;
}

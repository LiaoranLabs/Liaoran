/**
 * Envelope-wrapped workspace file tools (read/write/edit/list/find/grep/
 * delete/bash).
 *
 * Think auto-registers these off `this.workspace`, but also exposes the
 * factory (`@cloudflare/think/tools/workspace`) — so, exactly like
 * `fetch_url` wraps Think's fetch, we build them ourselves and return
 * them from the agent's getTools() to OVERRIDE the auto-registered ones.
 * A probe on `read` confirmed the override takes effect (the stored
 * result came back as `{ ok, data, error }`, not Think's bare object).
 *
 * Each tool keeps Think's execute (the real file operation) untouched;
 * we only wrap the result in the standard tool envelope — thrown errors
 * become toolErr — and strip Think's own `toModelOutput` so the model
 * reads the serialized envelope directly. One contract for every tool.
 */
import { createWorkspaceTools } from "@cloudflare/think/tools/workspace";
import type { Tool, ToolSet } from "ai";
import { stripAnsi } from "@liaoran/shared/agent/tool-results";
import { wrapToolEnvelope } from "./envelope-wrap";
import type { ToolDeps } from "./types";

/** Strip ANSI from a tool result's stdout/stderr (bash) — a no-op for
 * the file tools, which carry neither. */
function stripExecAnsi(out: unknown): unknown {
  if (!out || typeof out !== "object") return out;
  const o = out as Record<string, unknown>;
  if (typeof o.stdout !== "string" && typeof o.stderr !== "string") return out;
  return {
    ...o,
    ...(typeof o.stdout === "string" ? { stdout: stripAnsi(o.stdout) } : {}),
    ...(typeof o.stderr === "string" ? { stderr: stripAnsi(o.stderr) } : {}),
  };
}

export function createEnvelopedWorkspaceTools(
  deps: Pick<ToolDeps, "workspace">,
): ToolSet {
  const tools = createWorkspaceTools(
    deps.workspace as unknown as Parameters<typeof createWorkspaceTools>[0],
  );
  const out: ToolSet = {};
  for (const [name, tool] of Object.entries(tools)) {
    if (tool) out[name] = wrapToolEnvelope(name, tool as Tool, stripExecAnsi);
  }
  return out;
}

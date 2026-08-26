
import { createWorkspaceTools } from "@cloudflare/think/tools/workspace";
import type { Tool, ToolSet } from "ai";
import { stripAnsi } from "@liaoran/shared/agent/tool-results";
import { wrapToolEnvelope } from "./envelope-wrap";
import type { ToolDeps } from "./types";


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

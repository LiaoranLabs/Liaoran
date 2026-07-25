/**
 * Wrap a framework-owned tool (Think's workspace / skill tools) so its
 * result rides in the standard { ok, data, error } envelope: keep the
 * original execute, wrap the return in toolOk (thrown errors →
 * toolErr(`${name}_failed`)), and strip any toModelOutput so the model
 * reads the serialized envelope directly — one contract for every tool.
 *
 * For tools whose result is a string, `data` is that string; the
 * clients render string / TextResult data as text. Tools with their own
 * plan-gate / toModelOutput needs (fetch_url, execute_code, sandbox)
 * wrap inline instead of using this.
 */
import type { Tool } from "ai";
import { toolErr, toolOk } from "@liaoran/shared/agent/tool-results";

export function wrapToolEnvelope(
  name: string,
  base: Tool,
  /** Optional post-processor for the raw result before it's enveloped
   * (e.g. strip ANSI from a bash tool's stdout). */
  transform?: (out: unknown) => unknown,
): Tool {
  const baseExecute = base.execute;
  if (!baseExecute) return base;
  return {
    ...base,
    toModelOutput: undefined,
    execute: (async (args, opts) => {
      try {
        const out = await baseExecute(args, opts);
        return toolOk(transform ? transform(out) : out);
      } catch (e) {
        return toolErr(
          `${name}_failed`,
          e instanceof Error ? e.message : String(e),
        );
      }
    }) as Tool["execute"],
  };
}

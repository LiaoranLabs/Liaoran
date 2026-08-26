
import type { Tool } from "ai";
import { toolErr, toolOk } from "@liaoran/shared/agent/tool-results";

export function wrapToolEnvelope(
  name: string,
  base: Tool,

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

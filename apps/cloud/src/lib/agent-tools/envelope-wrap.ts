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
        let out = await baseExecute(args, opts);
        if (out && typeof out === "object" && Symbol.asyncIterator in out) {
          let last: unknown;
          for await (const value of out) last = value;
          out = last;
        }
        if (
          out &&
          typeof out === "object" &&
          "error" in out &&
          typeof out.error === "string"
        ) {
          return toolErr(`${name}_failed`, out.error);
        }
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

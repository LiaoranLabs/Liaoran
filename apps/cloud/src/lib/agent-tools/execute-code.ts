import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { toolErr, toolOk } from "@liaoran/shared/agent/tool-results";
import { isNotFound } from "../../agent/workspace-files.ts";
import { errorMessage } from "../log.ts";
import { typeboxSchema } from "./schema.ts";
import type { ToolDeps } from "./types";

export function createExecuteCodeTool(deps: ToolDeps) {
  if (!deps.codemode) return null;
  const { runtime, tools } = deps.codemode;
  return tool({
    description: [
      "Run JavaScript in an isolated durable workspace. Write an async function body; return the result.",
      "Use a direct tool for a single operation. Batch related work in one program and describe the goal in the title.",
      "The tools namespace is already imported from codemode:tools. Tool results contain text, isError, and details.",
      "Use tools for task data. node:fs/promises reads and writes the same shared user workspace as the file tools, within this run's file permissions.",
      `Available tools: ${Object.keys(tools).join(", ")}.`,
    ].join("\n"),
    inputSchema: typeboxSchema(
      Type.Object({
        title: Type.String({
          pattern: "\\S",
          description:
            "One short phrase in the user's language describing the purpose, e.g. 'Check economic releases' or 'Prepare the market brief'. Omit tool names, operation lists, temporary files, IDs and secrets.",
        }),
        code: Type.String({ description: "JavaScript async function body." }),
      }),
    ),
    execute: async ({ code }, { toolCallId, abortSignal }) => {
      try {
        abortSignal?.throwIfAborted();
        let handle;
        try {
          handle = await runtime.getExec(toolCallId, {
            backend: "javascript",
            encoding: "utf8",
          });
        } catch (error) {
          if (!isNotFound(error)) throw error;
          handle = await runtime.exec(
            `import * as tools from "codemode:tools";\nexport default async function() {\n${code}\n}`,
            {
              id: toolCallId,
              backend: "javascript",
              encoding: "utf8",
              timeoutMs: 60_000,
              onInterrupt: "replay",
            },
          );
        }
        const execution = handle;
        const cancel = () => {
          void execution.kill("SIGTERM").catch(() => {});
        };
        abortSignal?.addEventListener("abort", cancel, { once: true });
        if (abortSignal?.aborted) cancel();
        try {
          const result = await execution.result();
          return result.exitCode === 0
            ? toolOk(result)
            : toolErr(
                "execute_code_failed",
                result.stderr || `Execution exited with ${result.exitCode}`,
              );
        } finally {
          abortSignal?.removeEventListener("abort", cancel);
          execution[Symbol.dispose]?.();
        }
      } catch (error) {
        return toolErr("execute_code_failed", errorMessage(error));
      }
    },
  });
}

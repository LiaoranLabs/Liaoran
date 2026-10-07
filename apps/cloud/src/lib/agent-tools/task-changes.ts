import { toolErr, toolOk } from "@liaoran/shared/agent/tool-results";
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import { errorMessage } from "../log";
import { readTaskChangesForAgent } from "../../services/task-changes";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  limit: Type.Optional(
    Type.Number({
      description: "Max changes to return. Default 100, capped at 200.",
      minimum: 1,
      maximum: 200,
    }),
  ),
});

export function createTaskChangesTool(deps: ToolDeps) {
  return tool({
    description:
      "Use only when the current task or user request requires reviewing changes to workspace tasks. This is not a routine startup check for external checks, research, or deliverables unrelated to task changes. List the tasks that changed since your last successfully completed run — the incremental alternative to re-scanning with tasks_list. Rows are current state (not diffs) and exclude changes you made yourself. `reset: true` means no incremental history exists yet (first use or a history reset): use tasks_list to establish the relevant working set if the work requires it. Your cursor advances when this run finishes cleanly (run completion; for chats, the end of the turn), so a failed run re-delivers the same window.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      try {
        const result = await readTaskChangesForAgent(deps.db, {
          agentId: deps.agentId,
          agentTaskId: deps.agentTaskId,
          limit: args.limit,
        });
        return toolOk(result);
      } catch (error) {
        return toolErr(
          "changes_unavailable",
          `Could not read the incremental change feed (${errorMessage(error)}). Fall back to tasks_list.`,
          true,
        );
      }
    },
  });
}

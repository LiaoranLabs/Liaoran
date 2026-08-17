/**
 * task_changes — incremental feed of task changes since this agent's
 * last successfully COMPLETED run, read off the sync oplog cursor
 * (services/task-changes). Read-only from the model's point of view;
 * the cursor itself advances only when the run completes.
 */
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
      "List the tasks that changed since your last successfully completed run — the incremental alternative to re-scanning with tasks_list. Rows are current state (not diffs) and exclude changes you made yourself. `reset: true` means no incremental history exists yet (first use or a history reset): fall back to tasks_list for that run. Your cursor advances when this run finishes cleanly (run completion; for chats, the end of the turn), so a failed run re-delivers the same window.",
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

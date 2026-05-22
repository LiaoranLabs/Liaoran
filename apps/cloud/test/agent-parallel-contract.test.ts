import { describe, expect, it } from "vitest";

import agentTaskSource from "../src/services/agent-task.ts?raw";
import taskWorkflowSource from "../src/services/task-workflow.ts?raw";

describe("agent parallel dispatch contract", () => {
  it("does not serialize pending claims by agent", () => {
    expect(agentTaskSource).toContain("task_id NOT IN");
    expect(agentTaskSource).not.toContain("at.agent_id NOT IN");
    expect(agentTaskSource).not.toContain(
      "SELECT agent_id FROM agent_tasks WHERE status = 'running'",
    );
  });

  it("keeps per-task active-run gates without blocking the whole agent", () => {
    expect(taskWorkflowSource).toContain(
      "Task already has a running agent task.",
    );
    expect(taskWorkflowSource).toContain(
      "Task already has a pending agent task queued.",
    );
    expect(taskWorkflowSource).not.toContain("already has an active task.");
    expect(taskWorkflowSource).not.toContain(
      "const activeTasksForAgent = await listActiveTasksForAgent",
    );
  });
});

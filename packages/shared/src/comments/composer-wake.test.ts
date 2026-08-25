import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveCommentComposerWake } from "./composer-wake.ts";

const bound = { provider: "claude", model: "claude-sonnet-5" };
const AGENTS = [
  { id: "a1", botConfig: { persona: "custom", ...bound } },
  { id: "liao", botConfig: { persona: "liaoran", ...bound } },
  { id: "unbound", botConfig: { persona: "bare" } },
];

function run(status: string, agentId = "a1", kind = "task") {
  return {
    id: `run-${agentId}`,
    agentId,
    startedAt: "2026-08-25T00:00:00.000Z",
    status,
    kind,
  };
}

describe("resolveCommentComposerWake", () => {
  it("wakes the bound assignee when no run is active", () => {
    const wake = resolveCommentComposerWake({
      agents: AGENTS,
      assigneeId: "a1",
      agentTasks: [],
    });
    assert.equal(wake.commentAgent?.id, "a1");
    assert.equal(wake.canTrigger, true);
    assert.equal(wake.parkedRun, false);
    assert.equal(wake.resumeAgentTaskId, null);
    assert.equal(wake.handsOverTask, false);
  });

  it("falls back to the Liaoran persona on unassigned tasks", () => {
    const wake = resolveCommentComposerWake({
      agents: AGENTS,
      assigneeId: null,
      agentTasks: [],
    });
    assert.equal(wake.commentAgent?.id, "liao");
    assert.equal(wake.canTrigger, true);
    assert.equal(wake.handsOverTask, true);
  });

  it("does not double-dispatch over a pending/running run", () => {
    for (const status of ["pending", "running"]) {
      const wake = resolveCommentComposerWake({
        agents: AGENTS,
        assigneeId: "a1",
        agentTasks: [run(status)],
      });
      assert.equal(wake.canTrigger, false, status);
    }
  });

  it("wakes a run parked in discussion — the reply IS its wake-up", () => {
    const wake = resolveCommentComposerWake({
      agents: AGENTS,
      assigneeId: "a1",
      agentTasks: [run("discussion")],
    });
    assert.equal(wake.parkedRun, true);
    assert.equal(wake.canTrigger, true);
    assert.equal(wake.resumeAgentTaskId, "run-a1");
    assert.equal(
      wake.resumeAgentTaskStartedAt,
      "2026-08-25T00:00:00.000Z",
    );
    assert.equal(wake.handsOverTask, false);
  });

  it("resumes the agent that asked even when ownership changed", () => {
    const wake = resolveCommentComposerWake({
      agents: AGENTS,
      assigneeId: "liao",
      agentTasks: [run("discussion", "a1")],
    });
    assert.equal(wake.commentAgent?.id, "a1");
    assert.equal(wake.resumeAgentTaskId, "run-a1");
    assert.equal(wake.canTrigger, true);
  });

  it("treats a discussion chat run as busy, not parked", () => {
    const wake = resolveCommentComposerWake({
      agents: AGENTS,
      assigneeId: "a1",
      agentTasks: [run("discussion", "a1", "chat")],
    });
    assert.equal(wake.parkedRun, false);
    assert.equal(wake.canTrigger, false);
  });

  it("never triggers an agent without a bound provider/model", () => {
    const wake = resolveCommentComposerWake({
      agents: AGENTS,
      assigneeId: "unbound",
      agentTasks: [],
    });
    assert.equal(wake.commentAgent?.id, "unbound");
    assert.equal(wake.canTrigger, false);
  });
});

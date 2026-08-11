import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveCommentComposerWake } from "./composer-wake.ts";

const bound = { provider: "claude", model: "claude-sonnet-5" };
const AGENTS = [
  { id: "a1", botConfig: { persona: "custom", ...bound } },
  { id: "liao", botConfig: { persona: "liaoran", ...bound } },
  { id: "unbound", botConfig: { persona: "bare" } },
];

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
  });

  it("falls back to the Liaoran persona on unassigned tasks", () => {
    const wake = resolveCommentComposerWake({
      agents: AGENTS,
      assigneeId: null,
      agentTasks: [],
    });
    assert.equal(wake.commentAgent?.id, "liao");
    assert.equal(wake.canTrigger, true);
  });

  it("does not double-dispatch over a pending/running run", () => {
    for (const status of ["pending", "running"]) {
      const wake = resolveCommentComposerWake({
        agents: AGENTS,
        assigneeId: "a1",
        agentTasks: [{ status, kind: "task" }],
      });
      assert.equal(wake.canTrigger, false, status);
    }
  });

  it("wakes a run parked in discussion — the reply IS its wake-up", () => {
    const wake = resolveCommentComposerWake({
      agents: AGENTS,
      assigneeId: "a1",
      agentTasks: [{ status: "discussion", kind: "task" }],
    });
    assert.equal(wake.parkedRun, true);
    assert.equal(wake.canTrigger, true);
  });

  it("treats a discussion chat run as busy, not parked", () => {
    const wake = resolveCommentComposerWake({
      agents: AGENTS,
      assigneeId: "a1",
      agentTasks: [{ status: "discussion", kind: "chat" }],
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

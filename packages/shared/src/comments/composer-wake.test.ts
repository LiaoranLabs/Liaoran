import assert from "node:assert/strict";
import test from "node:test";
import { resolveCommentComposerWake } from "./composer-wake.ts";

const bound = { provider: "cloudflare", model: "model" };
const liaoran = { id: "liaoran", botConfig: { persona: "liaoran", ...bound } };
const helper = { id: "helper", botConfig: bound };
const agents = [liaoran, helper];

test("does not wake any agent from a comment on an unassigned task", () => {
  const wake = resolveCommentComposerWake({
    agents,
    assigneeId: null,
    agentTasks: [],
  });
  assert.equal(wake.commentAgent, undefined);
  assert.equal(wake.canTrigger, false);
});

test("wakes the assigned agent", () => {
  const wake = resolveCommentComposerWake({
    agents,
    assigneeId: helper.id,
    agentTasks: [],
  });
  assert.equal(wake.commentAgent, helper);
  assert.equal(wake.canTrigger, true);
});

test("resumes a run waiting for a reply even when the task is unassigned", () => {
  const wake = resolveCommentComposerWake({
    agents,
    assigneeId: null,
    agentTasks: [
      {
        id: "run-1",
        agentId: liaoran.id,
        startedAt: "2026-10-08T00:00:00.000Z",
        status: "discussion",
        kind: "task",
      },
    ],
  });
  assert.equal(wake.commentAgent, liaoran);
  assert.equal(wake.resumeAgentTaskId, "run-1");
  assert.equal(wake.canTrigger, true);
});

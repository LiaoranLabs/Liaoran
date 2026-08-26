import { describe, expect, it } from "vitest";

import {
  planGateRunPolicy,
  quietScheduledAutomationForMessage,
  shouldStampTaskForReview,
  taskAutomationSettlementPolicy,
  withScheduledAutomationContract,
} from "../src/agent/scheduled-automation";
import {
  isQuietTaskAssistant,
  isQuietScheduledAutomation,
  shouldUseQuietTaskAssistantLifecycle,
  TASK_ASSISTANT_MODE_MARKER,
  workLoopTaskId,
} from "../src/lib/task-automation-mode";
import { deriveStableEntityId } from "../src/lib/stable-entity-id";

describe("scheduled automation lifecycle contract", () => {
  it("opts only explicitly marked recurring assistants into quiet mode", () => {
    expect(
      isQuietScheduledAutomation({
        description: `Instructions\n${TASK_ASSISTANT_MODE_MARKER}`,
        recurrence: { rule: "daily" },
      }),
    ).toBe(true);
    expect(
      isQuietScheduledAutomation({
        description: `Instructions\n${TASK_ASSISTANT_MODE_MARKER}`,
        recurrence: null,
      }),
    ).toBe(false);
    expect(
      isQuietScheduledAutomation({
        description: "Ordinary weekly report",
        recurrence: { rule: "weekly" },
      }),
    ).toBe(false);
  });

  it("keeps the built-in coordinator quiet after its editable marker is removed", async () => {
    const agentId = crypto.randomUUID();
    const taskId = await deriveStableEntityId(
      "onboarding-work-loop",
      agentId,
    );

    await expect(
      isQuietTaskAssistant({
        id: taskId,
        assigneeId: agentId,
        description: "User-edited instructions without an internal marker",
        recurrence: { rule: "daily" },
      }),
    ).resolves.toBe(true);
    await expect(
      isQuietTaskAssistant({
        id: crypto.randomUUID(),
        assigneeId: agentId,
        description: "Ordinary recurring task",
        recurrence: { rule: "daily" },
      }),
    ).resolves.toBe(false);
  });

  it("keeps Run Now quiet for the stable coordinator but makes replies interactive", async () => {
    const assigneeId = crypto.randomUUID();
    const task = {
      id: await workLoopTaskId(assigneeId),
      assigneeId,
      description: "User-edited instructions without an internal marker",
      recurrence: { rule: "daily" },
    };

    await expect(
      shouldUseQuietTaskAssistantLifecycle(task),
    ).resolves.toBe(true);
    await expect(
      shouldUseQuietTaskAssistantLifecycle(task, {
        triggerCommentId: crypto.randomUUID(),
      }),
    ).resolves.toBe(false);
    await expect(
      shouldUseQuietTaskAssistantLifecycle(task, {
        resumeAgentTaskId: crypto.randomUUID(),
      }),
    ).resolves.toBe(false);
  });

  it("marks only the dispatch-created message as quiet", () => {
    expect(
      quietScheduledAutomationForMessage({
        quietRun: true,
        quietMessage: true,
      }),
    ).toBe(true);
    expect(
      quietScheduledAutomationForMessage({
        quietRun: true,
        quietMessage: false,
      }),
    ).toBe(false);
    expect(
      quietScheduledAutomationForMessage({
        quietRun: false,
        quietMessage: true,
      }),
    ).toBe(false);
  });

  it("does not stamp a recurring task merely because its run completed", () => {
    expect(
      shouldStampTaskForReview({
        quietScheduledAutomation: false,
        recurringTask: true,
      }),
    ).toBe(false);
    expect(
      shouldStampTaskForReview({
        quietScheduledAutomation: false,
        recurringTask: false,
      }),
    ).toBe(true);
  });

  it("does not alter ordinary agent system prompts", () => {
    expect(
      withScheduledAutomationContract("Base prompt", {
        scheduledAutomation: false,
        quietScheduledAutomation: false,
      }),
    ).toBe("Base prompt");
  });

  it("requires an empty response from every no-result scheduled automation", () => {
    const system = withScheduledAutomationContract("Base prompt", {
      scheduledAutomation: true,
      quietScheduledAutomation: false,
    });

    expect(system).toContain("Task Automation Output Contract");
    expect(system).toContain(
      "Plain final assistant text is not a delivery channel",
    );
    expect(system).toContain("empty (zero characters)");
    expect(system).toContain("安静结束");
    expect(system).not.toContain("scheduler control task");
  });

  it("never turns scheduled closing text into a task comment or question", () => {
    const status =
      "No human-side changes. No concrete new result, durable change, actionable item, risk, or essential clarification to report.";

    expect(
      taskAutomationSettlementPolicy({
        scheduledAutomation: true,
        quietScheduledAutomation: false,
        hasSourceTask: true,
        summary: status,
        turnCommentPosted: false,
      }),
    ).toEqual({ questionSummary: "", postClosingSummary: false });
  });

  it("keeps automatic closing comments for interactive task runs", () => {
    const summary = "Here is the result.";

    expect(
      taskAutomationSettlementPolicy({
        scheduledAutomation: false,
        quietScheduledAutomation: false,
        hasSourceTask: true,
        summary,
        turnCommentPosted: false,
      }),
    ).toEqual({ questionSummary: summary, postClosingSummary: true });
    expect(
      taskAutomationSettlementPolicy({
        scheduledAutomation: false,
        quietScheduledAutomation: false,
        hasSourceTask: true,
        summary,
        turnCommentPosted: true,
      }).postClosingSummary,
    ).toBe(false);
  });

  it("keeps the built-in quiet lifecycle explicit-comment-only", () => {
    expect(
      taskAutomationSettlementPolicy({
        scheduledAutomation: false,
        quietScheduledAutomation: true,
        hasSourceTask: true,
        summary: "No changes.",
        turnCommentPosted: false,
      }),
    ).toEqual({ questionSummary: "", postClosingSummary: false });
  });

  it("protects the recurring control task and requires a quiet settle", () => {
    const system = withScheduledAutomationContract("Base prompt", {
      scheduledAutomation: true,
      quietScheduledAutomation: true,
    });

    expect(system).toContain("override conflicting instructions anywhere");
    expect(system).toContain(
      "Never update, complete, reassign, or comment on that control task",
    );
    expect(system).toContain("Do not call update_plan");
    expect(system).toContain("Describing silence is itself prohibited");
    expect(system).toContain("Never call task_comment merely to say");
    expect(system).toContain("empty (zero characters)");
    expect(system).toContain("at most one focused clarification");
    expect(system).toContain("never wait, park the run, or enter discussion");
  });

  it("never parks a scheduled run at a plan gate", () => {
    const first = planGateRunPolicy("webAccess", {
      alreadyWarned: false,
      quietScheduledAutomation: true,
    });
    const repeated = planGateRunPolicy("webAccess", {
      alreadyWarned: true,
      quietScheduledAutomation: true,
    });

    expect(first.parkForUserDecision).toBe(false);
    expect(first.reason).toContain("end this scheduled run");
    expect(repeated.parkForUserDecision).toBe(false);
    expect(repeated.reason).toContain("Stop calling tools");
    expect(repeated.reason).toContain("Do not pause, wait, or enter discussion");
  });

  it("keeps the existing question-parking policy for ordinary runs", () => {
    expect(
      planGateRunPolicy("webAccess", {
        alreadyWarned: false,
        quietScheduledAutomation: false,
      }).parkForUserDecision,
    ).toBe(false);
    expect(
      planGateRunPolicy("webAccess", {
        alreadyWarned: true,
        quietScheduledAutomation: false,
      }).parkForUserDecision,
    ).toBe(true);
  });
});

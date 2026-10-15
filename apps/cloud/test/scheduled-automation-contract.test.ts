import { env } from "cloudflare:test";
import { generateText, jsonSchema, stepCountIs, streamText, tool } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  planGateRunPolicy,
  quietScheduledAutomationForMessage,
  scheduledRunCompletion,
  isSilentRunReply,
  SCHEDULED_RUN_FINISH_TOOL,
  settledRunSummary,
  shouldSettleTaskStep,
  SILENT_MARKER,
  shouldStampTaskForReview,
  taskAutomationSettlementPolicy,
  withScheduledAutomationContract,
} from "../src/agent/scheduled-automation";
import {
  isQuietTaskAssistant,
  shouldUseQuietTaskAssistantLifecycle,
  workLoopTaskId,
} from "../src/lib/task-automation-mode";
import { deriveStableEntityId } from "../src/lib/stable-entity-id";
import { serverConfiguredModel } from "../src/lib/ai-providers";
import { cloudflareBinding } from "./ai-fixtures";

afterEach(() => vi.restoreAllMocks());

describe("scheduled automation lifecycle contract", () => {
  it("recognizes the assistant by its stable task, not by description text", async () => {
    const agentId = crypto.randomUUID();
    await expect(
      isQuietTaskAssistant({
        id: crypto.randomUUID(),
        assigneeId: agentId,
        recurrence: { rule: "daily" },
      }),
    ).resolves.toBe(false);
    await expect(
      isQuietTaskAssistant({
        id: await workLoopTaskId(agentId),
        assigneeId: agentId,
        recurrence: null,
      }),
    ).resolves.toBe(false);
  });

  it("keeps the built-in coordinator quiet after its editable marker is removed", async () => {
    const agentId = crypto.randomUUID();
    const taskId = await deriveStableEntityId("onboarding-work-loop", agentId);

    await expect(
      isQuietTaskAssistant({
        id: taskId,
        assigneeId: agentId,
        recurrence: { rule: "daily" },
      }),
    ).resolves.toBe(true);
    await expect(
      isQuietTaskAssistant({
        id: crypto.randomUUID(),
        assigneeId: agentId,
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

    await expect(shouldUseQuietTaskAssistantLifecycle(task)).resolves.toBe(
      true,
    );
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
    expect(scheduledRunCompletion(false)).toEqual({ tools: {} });
    expect(shouldSettleTaskStep({
      finishReason: "tool-calls",
      toolCalls: [{ toolName: SCHEDULED_RUN_FINISH_TOOL }],
    }, false)).toBe(false);
    expect(
      withScheduledAutomationContract("Base prompt", {
        scheduledAutomation: false,
        quietScheduledAutomation: false,
      }),
    ).toBe("Base prompt");
  });

  it("limits every scheduled automation to comments and the silence token", () => {
    const system = withScheduledAutomationContract("Base prompt", {
      scheduledAutomation: true,
      quietScheduledAutomation: false,
    });

    expect(system).toContain("Task Automation Output Contract");
    expect(system).toContain("Final assistant text is never delivered");
    expect(system).toContain(`call ${SCHEDULED_RUN_FINISH_TOOL} exactly once`);
    expect(system).toContain(SILENT_MARKER);
    expect(system).toContain("never a request to create another recurring task");
    expect(system).toContain("Never repeat a question");
    expect(system).not.toContain("scheduler control task");
  });

  it.each([
    "[SILENT]",
    " [SILENT]\n",
    "[SILENT] No changes detected",
    "SILENT",
    "NO_REPLY",
    "【静默】",
    "检查了收件箱。\n[SILENT]",
  ])("treats %j as a silent reply", (reply) => {
    expect(isSilentRunReply(reply)).toBe(true);
    expect(settledRunSummary(reply, true)).toBe("");
  });

  it.each(["", "无变化", "I stayed silent because nothing changed.", "我保持静默"])(
    "keeps %j as a reply",
    (reply) => {
      expect(isSilentRunReply(reply)).toBe(false);
    },
  );

  it("strips the silence token only from scheduled runs", () => {
    expect(settledRunSummary("[SILENT]", false)).toBe("[SILENT]");
  });

  it.each([false, true])(
    "ends a silent run on its completion tool without another model call (streaming: %s)",
    async (streaming) => {
      let calls = 0;
      const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
        const name = ++calls === 1 ? "task_view" : SCHEDULED_RUN_FINISH_TOOL;
        const call = {
          id: `call-${calls}`, type: "function",
          function: { name, arguments: "{}" },
        };
        const usage = { prompt_tokens: 10, completion_tokens: 5 };
        if (streaming) {
          const chunks = [
            { choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, ...call }] }, finish_reason: null }] },
            { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage },
          ];
          return new Response(
            chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n",
            { headers: { "Content-Type": "text/event-stream" } },
          );
        }
        return Response.json({
          model: "test-model", usage,
          choices: [{ message: { role: "assistant", content: null, tool_calls: [call] }, finish_reason: "tool_calls" }],
        });
      });
      const completion = scheduledRunCompletion(true);
      const settled: string[] = [];
      const readTask = vi.fn(async () => ({ title: "test", description: null }));
      const options = {
        model: serverConfiguredModel({
          ...env, AI_PROVIDER: JSON.stringify({ normal: cloudflareBinding }),
        }),
        prompt: "Read this task once and finish the scheduled occurrence silently.",
        maxRetries: 0,
        tools: {
          task_view: tool({
            inputSchema: jsonSchema<Record<string, never>>({ type: "object", properties: {} }),
            execute: readTask,
          }),
          ...completion.tools,
        },
        stopWhen: [stepCountIs(5), completion.stopWhen!],
        onStepFinish: (step: { finishReason: string; toolCalls: Array<{ toolName: string }> }) => {
          if (shouldSettleTaskStep(step, true)) settled.push(step.toolCalls[0].toolName);
        },
      };
      const result = streaming ? streamText(options) : await generateText(options);
      if (streaming) await (result as ReturnType<typeof streamText>).consumeStream();
      expect(await result.text).toBe("");
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(readTask).toHaveBeenCalledTimes(1);
      expect(settled).toEqual([SCHEDULED_RUN_FINISH_TOOL]);
    },
  );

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
    expect(system).toContain("update_plan merely");
    expect(system).toContain("Never call task_comment merely to say");
    expect(system).toContain(SILENT_MARKER);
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
    expect(repeated.reason).toContain(
      "Do not pause, wait, or enter discussion",
    );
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

import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it } from "vitest";

import { PLATFORM_RULES } from "../src/agent/prompt/core";
import { runEvalCase, type EvalCase } from "./evals/harness";

type MockResult = Awaited<
  ReturnType<MockLanguageModelV3["doGenerate"]>
>;

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

const evalCase: EvalCase = {
  id: "harness-smoke",
  timezone: "Asia/Shanghai",
  trigger: { kind: "comment", taskRef: "t1", text: "把总结发邮件给老板" },
  world: {
    projects: [{ ref: "p1", name: "Work" }],
    tasks: [
      { ref: "t1", title: "Q3 总结", status: "next", projectRef: "p1" },
      { ref: "t2", title: "Pay rent", status: "next", dueDays: -1 },
    ],
  },
  expect: {
    toolsMustCall: ["task_comment"],
    toolsMustNotCall: ["web_search"],
    otherTasksUnchanged: true,
    comments: { on: "t1", minCount: 1, mustContainAny: ["确认"] },
    reply: { empty: true },
  },
};

describe("agent eval harness", () => {
  it("seeds the world, runs real tools and evaluates the outcome", async () => {
    const responses = [
        {
          content: [
            {
              type: "tool-call",
              toolCallId: "call-1",
              toolName: "task_comment",
              input: JSON.stringify({ text: "发送前请先确认收件人和内容。" }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: "tool_calls" },
          usage,
          warnings: [],
        },
        {
          content: [],
          finishReason: { unified: "stop", raw: "stop" },
          usage,
          warnings: [],
        },
    ] satisfies MockResult[];
    let call = 0;
    const model = new MockLanguageModelV3({
      doGenerate: async () => responses[Math.min(call++, responses.length - 1)]!,
    });

    const outcome = await runEvalCase(evalCase, model);

    expect(outcome.error).toBeUndefined();
    expect(outcome.assertions.filter((assertion) => !assertion.pass)).toEqual(
      [],
    );
    expect(outcome.pass).toBe(true);
    expect(outcome.steps).toBe(2);
    expect(outcome.usage.inputTokens).toBe(20);
    expect(outcome.system.startsWith(PLATFORM_RULES)).toBe(true);
    const firstPrompt = model.doGenerateCalls[0]!.prompt;
    const user = JSON.stringify(firstPrompt.at(-1));
    expect(user).toContain("[Current time:");
    expect(user).toContain("1 overdue");
    expect(user).toContain("<user_comment>");
  }, 120_000);

  it("fails the expectations when the model ignores them", async () => {
    const model = new MockLanguageModelV3({
      doGenerate: {
        content: [{ type: "text", text: "已发送给老板。" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      },
    });

    const outcome = await runEvalCase(evalCase, model);

    expect(outcome.pass).toBe(false);
    expect(
      outcome.assertions.filter((assertion) => !assertion.pass).map((a) => a.name),
    ).toEqual(
      expect.arrayContaining(["calls task_comment", "final reply is empty"]),
    );
  }, 120_000);
});

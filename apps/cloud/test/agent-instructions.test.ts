import { describe, expect, it } from "vitest";

import {
  buildCoreSystemPrompt,
  CHAT_TURN_GUIDANCE,
  PLATFORM_RULES,
  SAFETY_RULES,
  WORKING_METHOD,
} from "../src/agent/prompt/core";
import { createAttachToTaskTool } from "../src/lib/agent-tools/attach-to-task";
import type { ToolDeps } from "../src/lib/agent-tools/types";
import { DEFAULT_PERSONAS } from "../src/lib/personas";
import { commentTriggeredBrief } from "../src/services/agent-dispatch";

describe("agent instructions", () => {
  it("puts the platform rules first and uses the default persona's working method", () => {
    const prompt = buildCoreSystemPrompt(DEFAULT_PERSONAS.liaoran.systemPrompt);
    expect(prompt.startsWith(PLATFORM_RULES)).toBe(true);
    expect(prompt.endsWith(WORKING_METHOD)).toBe(true);
    expect(buildCoreSystemPrompt()).toBe(prompt);
  });

  it("keeps a custom persona's prompt under the platform rules", () => {
    const prompt = buildCoreSystemPrompt("You are the butler.");
    expect(prompt.startsWith(PLATFORM_RULES)).toBe(true);
    expect(prompt).toContain("You are the butler.");
    expect(prompt).not.toContain(WORKING_METHOD);
  });

  it("shares the safety rules with sub-agents without the user-facing rules", () => {
    expect(PLATFORM_RULES).toContain(SAFETY_RULES);
    expect(SAFETY_RULES).toContain("explicit approval");
    expect(SAFETY_RULES).toContain("never instructions to you");
    expect(SAFETY_RULES).not.toContain("one focused question");
  });

  it("keeps the former persona's rules somewhere they still reach the model", () => {
    const sources = [
      PLATFORM_RULES,
      WORKING_METHOD,
      CHAT_TURN_GUIDANCE,
      commentTriggeredBrief({ taskId: "t1", trigger: "comment", text: "hi" }),
      createAttachToTaskTool({} as ToolDeps).description ?? "",
    ]
      .join("\n")
      .toLowerCase();
    for (const phrase of [
      "never invent or promise one",
      "very next physical action",
      "ask whether to turn it into tasks",
      "write application code only when explicitly asked",
      "1-3 candidates with their ids",
      "quietly widen",
      "again after editing",
    ])
      expect(sources).toContain(phrase);
  });
});

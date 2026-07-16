import { describe, expect, it } from "vitest";

import {
  pickAgentWriteBody,
  type AgentWriteBody,
} from "./agent-write-body";

describe("pickAgentWriteBody", () => {
  it("drops server-projected provider fields from mutation requests", () => {
    const projectedAgentBody = {
      name: "Existing agent",
      persona: "liaoran",
      systemPrompt: "Help with this task",
      tools: ["read"],
      provider: "openai",
      model: "gpt-server",
      ollamaBaseUrl: "https://server-only.example",
    } as AgentWriteBody & {
      provider: string;
      model: string;
      ollamaBaseUrl: string;
    };

    expect(pickAgentWriteBody(projectedAgentBody)).toEqual({
      name: "Existing agent",
      persona: "liaoran",
      systemPrompt: "Help with this task",
      tools: ["read"],
    });
  });
});

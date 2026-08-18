import { describe, expect, it } from "vitest";
import { getAllToolNames } from "../src/lib/ai-tools";
import { DEFAULT_PERSONAS } from "../src/lib/personas";
import {
  isSystemDefaultPersonaKey,
  normalizeDefaultPersonaBotConfig,
} from "../src/services/agent";

describe("default agent personas", () => {
  it("ships exactly one persona: the Liaoran secretary", () => {
    // Single-secretary decision (charter v2, 2026-08-18): the user-facing
    // multi-agent surface is retired; liaoran is the only seeded persona.
    expect(Object.keys(DEFAULT_PERSONAS)).toEqual(["liaoran"]);
    expect(DEFAULT_PERSONAS.liaoran?.persona).toBe("Liaoran");
  });

  it("enables connected MCP tools and every runtime tool", () => {
    // Sandbox tools included by design (default-enabled, user decision
    // 2026-07-05) — the max-plan call-time gate is the real control.
    expect(DEFAULT_PERSONAS.liaoran?.tools).toContain("mcp");
    expect(DEFAULT_PERSONAS.liaoran?.tools).toEqual(getAllToolNames());
    expect(DEFAULT_PERSONAS.liaoran?.tools).toContain("sandbox");
  });
});

describe("system-owned default persona configs", () => {
  it("recognizes only shipped default persona keys as system-owned", () => {
    expect(isSystemDefaultPersonaKey("liaoran")).toBe(true);
    // Retired presets (developer/manager) fall into the same unknown-key
    // branch as any custom persona: rows keep their stored botConfig.
    expect(isSystemDefaultPersonaKey("developer")).toBe(false);
    expect(isSystemDefaultPersonaKey(undefined)).toBe(false);
  });

  it("overrides prompt and tools for the liaoran key while preserving runtime fields", () => {
    const normalized = normalizeDefaultPersonaBotConfig({
      persona: "liaoran",
      systemPrompt: "user edited prompt",
      tools: ["not_real_tool"],
      provider: "openai",
      model: "gpt-test",
      ollamaBaseUrl: "http://localhost:11434",
      thinkingLevel: "high",
    });

    expect(normalized).toEqual({
      persona: "liaoran",
      systemPrompt: DEFAULT_PERSONAS.liaoran?.systemPrompt,
      tools: DEFAULT_PERSONAS.liaoran?.tools,
      provider: "openai",
      model: "gpt-test",
      ollamaBaseUrl: "http://localhost:11434",
      thinkingLevel: "high",
    });
  });

  it("leaves custom persona configs unchanged", () => {
    const config = {
      persona: "custom-researcher",
      systemPrompt: "custom prompt",
      tools: ["web_search"],
      provider: "openrouter",
      model: "model-a",
    };

    expect(normalizeDefaultPersonaBotConfig(config)).toBe(config);
  });
});

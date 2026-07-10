import { describe, expect, it } from "vitest";
import { getAllToolNames } from "../src/lib/ai-tools";
import { DEFAULT_PERSONAS } from "../src/lib/personas";
import {
  isSystemDefaultPersonaKey,
  normalizeDefaultPersonaBotConfig,
} from "../src/services/agent";

describe("default agent personas", () => {
  it("exposes only the core everyday workflow presets", () => {
    expect(Object.keys(DEFAULT_PERSONAS)).toEqual([
      "liaoran",
      "developer",
      "manager",
    ]);
    expect(DEFAULT_PERSONAS.liaoran?.persona).toBe("Liaoran");
    expect(DEFAULT_PERSONAS.developer?.persona).toBe("Developer");
    expect(DEFAULT_PERSONAS.manager?.persona).toBe("Manager");
    expect(DEFAULT_PERSONAS).not.toHaveProperty("team-advisor");
    expect(DEFAULT_PERSONAS).not.toHaveProperty("full-stack-developer");
    expect(DEFAULT_PERSONAS).not.toHaveProperty("project-manager");
  });

  it("keeps the persona API response shapes derivable from the defaults", () => {
    const recordResponse = Object.fromEntries(
      Object.entries(DEFAULT_PERSONAS).map(([key, value]) => [
        key,
        { ...value },
      ]),
    );
    expect(recordResponse).toHaveProperty("liaoran.systemPrompt");
    expect(recordResponse).toHaveProperty("developer.tools");
    expect(recordResponse).toHaveProperty("manager.persona", "Manager");

    const arrayResponse = Object.entries(DEFAULT_PERSONAS).map(([key, p]) => ({
      key,
      ...p,
    }));
    expect(arrayResponse).toHaveLength(3);
    expect(arrayResponse.map((p) => p.key)).toEqual([
      "liaoran",
      "developer",
      "manager",
    ]);
    expect(arrayResponse[0]).toEqual(
      expect.objectContaining({
        key: "liaoran",
        persona: "Liaoran",
        systemPrompt: expect.any(String),
        tools: expect.any(Array),
      }),
    );
  });

  it("enables connected MCP tools for the default working agents", () => {
    expect(DEFAULT_PERSONAS.liaoran?.tools).toContain("mcp");
    expect(DEFAULT_PERSONAS.developer?.tools).toContain("mcp");
    expect(DEFAULT_PERSONAS.manager?.tools).toContain("mcp");
  });

  it("activates every runtime tool for every default persona", () => {
    // Sandbox tools included by design (default-enabled, user decision
    // 2026-07-05) — the max-plan call-time gate is the real control.
    const allToolNames = getAllToolNames();

    expect(DEFAULT_PERSONAS.liaoran?.tools).toEqual(allToolNames);
    expect(DEFAULT_PERSONAS.developer?.tools).toEqual(allToolNames);
    expect(DEFAULT_PERSONAS.manager?.tools).toEqual(allToolNames);
    expect(DEFAULT_PERSONAS.liaoran?.tools).toContain("sandbox");
  });
});

describe("system-owned default persona configs", () => {
  it("recognizes only shipped default persona keys as system-owned", () => {
    expect(isSystemDefaultPersonaKey("liaoran")).toBe(true);
    expect(isSystemDefaultPersonaKey("developer")).toBe(true);
    expect(isSystemDefaultPersonaKey("manager")).toBe(true);
    expect(isSystemDefaultPersonaKey("custom-researcher")).toBe(false);
    expect(isSystemDefaultPersonaKey(undefined)).toBe(false);
  });

  it("overrides prompt and tools for default persona keys while preserving runtime fields", () => {
    const normalized = normalizeDefaultPersonaBotConfig({
      persona: "developer",
      systemPrompt: "user edited prompt",
      tools: ["not_real_tool"],
      provider: "openai",
      model: "gpt-test",
      ollamaBaseUrl: "http://localhost:11434",
      thinkingLevel: "high",
    });

    expect(normalized).toEqual({
      persona: "developer",
      systemPrompt: DEFAULT_PERSONAS.developer?.systemPrompt,
      tools: DEFAULT_PERSONAS.developer?.tools,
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

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_PERSONAS } from "../src/lib/personas";
import {
  isSystemDefaultPersonaKey,
  normalizeDefaultPersonaBotConfig,
} from "../src/services/agent";

const __dirname = dirname(fileURLToPath(import.meta.url));
const cloudRoot = resolve(__dirname, "..");

function readCloud(path: string): string {
  return readFileSync(resolve(cloudRoot, path), "utf8");
}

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

  it("guides Liaoran to produce rich HTML deliverables and ask before task creation", () => {
    const prompt = DEFAULT_PERSONAS.liaoran?.systemPrompt ?? "";
    expect(prompt).toContain("Use rich `.html`");
    expect(prompt).toContain("guides, research results, reports, decision docs");
    expect(prompt).toContain("Use Markdown only");
    expect(prompt).toContain("When the user asks for a plan");
    expect(prompt).toContain("Attach the HTML plan to the task");
    expect(prompt).toContain("ask one focused follow-up");
    expect(prompt).toContain(
      "Only create GTD tasks from the plan after the user explicitly says yes",
    );
  });

  it("uses the renamed manager preset when assigning project PM agents", () => {
    const source = readCloud("src/services/project.ts");
    expect(source).toContain('a.persona === "manager"');
    expect(source).not.toContain('a.persona === "project-manager"');
  });

  it("forwards persona seed options through the project creation route", () => {
    const source = readCloud("src/routes/projects.ts");
    expect(source).toContain("personas: input.personas");
    expect(source).toContain("provider: input.provider");
    expect(source).toContain("model: input.model");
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

  it("normalizes service read and write boundaries for default personas", () => {
    const agentSource = readCloud("src/services/agent.ts");
    const projectSource = readCloud("src/services/project.ts");

    expect(agentSource).toContain(
      "botConfig: normalizeDefaultPersonaBotConfig(parseBotConfig(row.botConfig))",
    );
    expect(agentSource).toMatch(
      /const normalizedConfig =\s+normalizeDefaultPersonaBotConfig\(mergedConfig\) \?\? mergedConfig/,
    );
    expect(projectSource).toContain("normalizeDefaultPersonaBotConfig");
  });
});

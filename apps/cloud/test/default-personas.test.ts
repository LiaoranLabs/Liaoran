import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_PERSONAS } from "../src/lib/personas";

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

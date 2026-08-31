import { describe, expect, it } from "vitest";
import { tool } from "ai";
import { z } from "zod";

import { PLAN_GATED_TOOLS } from "../src/agent/plan-gated-tools";
import { buildToolSet, type ToolDeps } from "../src/lib/agent-tools";
import { createExposePreviewTool } from "../src/lib/agent-tools/expose-preview";
import { VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE } from "../src/lib/agent-tools/preview-guidance";
import { getAllToolDefs } from "../src/lib/ai-tools";

// The capability split between parent / sub-agent / codemode sandbox
// rides on optional-dep builders returning null: a consumer whose deps
// lack `codemode` / `skillTools` must NOT receive execute_code or the
// skill tools even when the names are in its allowlist.
const bareDeps = {
  db: undefined,
  billingEnv: undefined,
  controlDb: undefined,
  workspace: undefined,
  userId: "u1",
  userName: null,
  agentId: "a1",
  agentName: null,
  agentTaskId: "at1",
  broadcast: async () => {},
  braveSearchApiKey: null,
} as unknown as ToolDeps;

describe("buildToolSet optional-dep skipping", () => {
  it("skips execute_code and skill tools when their deps are absent", () => {
    const tools = buildToolSet(bareDeps, [
      "tasks_list",
      "execute_code",
      "activate_skill",
      "read_skill_resource",
      "run_skill_script",
    ]);
    expect(Object.keys(tools).sort()).toEqual(["tasks_list"]);
  });

  it("re-binds skill tools when instances are provided", () => {
    const stub = tool({
      description: "stub",
      inputSchema: z.object({}),
      execute: async () => "ok",
    });
    const tools = buildToolSet(
      { ...bareDeps, skillTools: { activate_skill: stub } },
      ["activate_skill", "run_skill_script"],
    );
    expect(Object.keys(tools)).toEqual(["activate_skill"]);
  });

  it("skips the sandbox tools when deps.sandbox is absent (opt-in off)", () => {
    const tools = buildToolSet(bareDeps, [
      "tasks_list",
      "sandbox",
      "sandbox_cp",
      "start_server",
      "expose_preview",
    ]);
    expect(Object.keys(tools).sort()).toEqual(["tasks_list"]);
  });
});

describe("plan-gate derivation from the catalog", () => {
  it("derives sandbox gating for sandbox tools and start_server", () => {
    expect(PLAN_GATED_TOOLS.sandbox).toBe("sandbox");
    expect(PLAN_GATED_TOOLS.sandbox_cp).toBe("sandbox");
    expect(PLAN_GATED_TOOLS.start_server).toBe("sandbox");
  });
});

describe("tool catalog categories", () => {
  it("groups every project-container tool under sandbox", async () => {
    const tools = await getAllToolDefs();
    const categories = Object.fromEntries(
      tools.map((tool) => [tool.name, tool.category]),
    );

    expect(categories).toMatchObject({
      sandbox: "sandbox",
      sandbox_cp: "sandbox",
      start_server: "sandbox",
      expose_preview: "sandbox",
    });
  });

  it("guides Vite previews to allow the quick-tunnel hostname", async () => {
    const tools = await getAllToolDefs();
    expect(
      tools.find((tool) => tool.name === "expose_preview")?.description,
    ).toContain(VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE);

    const runtimeTool = createExposePreviewTool({
      sandbox: {
        getPreviewUrl: async () => "https://example.trycloudflare.com",
      },
    } as never);
    expect(runtimeTool?.description).toContain(
      VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE,
    );
  });
});

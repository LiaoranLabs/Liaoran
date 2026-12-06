import { describe, expect, it } from "vitest";

import {
  isPlanGateOpen,
  PLAN_GATED_TOOLS,
} from "../src/agent/plan-gated-tools";

describe("plan gate derivation", () => {
  // PLAN_GATED_TOOLS is derived from the tool catalog (lib/ai-tools.ts
  // planGate declarations). This parity pin exists so a catalog edit
  // that drops or renames a gate cannot silently make a paid feature
  // free on every plan — parent, sub-agent, and codemode sandbox all
  // enforce through this map.
  it("keeps every gated tool gated with its feature", () => {
    expect(PLAN_GATED_TOOLS).toEqual({
      browser: "webAccess",
      execute_code: "codeExecution",
      sandbox: "sandbox",
      sandbox_job: "sandbox",
      start_server: "sandbox",
      expose_preview: "sandbox",
      activate_skill: "skills",
      read_skill_resource: "skills",
      run_skill_script: "skills",
    });
  });

  it("fails closed when plan features are unresolvable", () => {
    expect(isPlanGateOpen("execute_code", null)).toBe(false);
  });

  it("keeps universally available tools open regardless of features", () => {
    expect(isPlanGateOpen("web_search", null)).toBe(true);
    expect(isPlanGateOpen("fetch_url", null)).toBe(true);
    expect(isPlanGateOpen("tasks_list", null)).toBe(true);
  });
});

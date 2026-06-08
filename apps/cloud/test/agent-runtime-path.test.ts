import { describe, expect, it } from "vitest";
import { isAgentRuntimePath } from "../src/lib/agent-runtime-path";

describe("isAgentRuntimePath", () => {
  it("keeps the frontend agents page out of the Think runtime mount", () => {
    expect(isAgentRuntimePath("/agents")).toBe(false);
    expect(isAgentRuntimePath("/agents/")).toBe(false);
    expect(isAgentRuntimePath("/agents/profile")).toBe(false);
  });

  it("recognizes Think runtime agent endpoints", () => {
    expect(isAgentRuntimePath("/agents/liaoran-task-agent/task-1")).toBe(true);
    expect(isAgentRuntimePath("/agents/user-workspace/user-1")).toBe(true);
    expect(isAgentRuntimePath("/agents/user-workspace/user-1/callback")).toBe(
      true,
    );
  });
});

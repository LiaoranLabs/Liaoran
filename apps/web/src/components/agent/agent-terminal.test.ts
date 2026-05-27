import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("AgentTerminal sheet layout", () => {
  it("uses a terminal-specific wide right sheet instead of the generic sheet cap", () => {
    const source = readFileSync(
      join(process.cwd(), "src/components/agent/agent-terminal.tsx"),
      "utf8",
    );

    expect(source).toContain("data-[side=right]:w-full");
    expect(source).toContain("data-[side=right]:sm:w-[min(92vw,72rem)]");
    expect(source).toContain("data-[side=right]:sm:max-w-none");
    expect(source).not.toContain("sm:max-w-3xl");
  });

  it("keeps terminal details collapsed and activity copy visible by default", () => {
    const source = readFileSync(
      join(process.cwd(), "src/components/agent/agent-terminal.tsx"),
      "utf8",
    );

    expect(source).toContain("Loading activity");
    expect(source).toContain("Agent activity");
    expect(source).toContain('detail?.agentName ?? "Agent activity"');
    expect(source).toContain("defaultToolExpanded={false}");
    expect(source).not.toContain("Loading transcript");
    expect(source).not.toContain('detail?.agentName ?? t("terminal.title")');
    expect(source).not.toContain("defaultToolExpanded\n");
  });
});

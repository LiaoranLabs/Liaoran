import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildRunView } from "@liaoran/shared/agent/run-view";
import { RunFeed } from "./run-feed";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("./tools", () => ({ renderCustomResult: () => null }));

describe("RunFeed", () => {
  it("displays the answer while reasoning is collapsed", () => {
    const { parts } = buildRunView(
      [
        {
          id: "answer",
          role: "assistant",
          parts: [
            { type: "reasoning", text: "Simple addition." },
            { type: "text", text: "1 + 1 = 2" },
          ],
        },
      ],
      () => "2026-09-22T12:00:00.000Z",
      {
        agentName: "Test agent",
        taskId: null,
        initialWorkspaceBinding: { projectId: null, projectName: null },
      },
    );
    const html = renderToStaticMarkup(
      <RunFeed parts={parts} status="completed" />,
    );

    expect(html).toContain("Thought · 2 words");
    expect(html).not.toContain("Simple addition.");
    expect(html).toContain("1 + 1 = 2");
    expect(html).toContain("Test agent");
  });
});

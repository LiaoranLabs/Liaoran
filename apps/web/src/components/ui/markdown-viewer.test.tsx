import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";

import { createWorkspaceMarkdownHrefResolver } from "@/lib/markdown-links";
import { MarkdownViewer } from "./markdown-viewer";

describe("MarkdownViewer", () => {
  it("resolves relative workspace file links from the current markdown file", () => {
    render(
      <MemoryRouter>
        <MarkdownViewer
          content="- [荷兰旅游计划](project-test-netherlands-travel-plan.md)"
          resolveHref={createWorkspaceMarkdownHrefResolver(
            "/.liaoran/memory/projects/test/MEMORY.md",
          )}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: "荷兰旅游计划" })).toHaveAttribute(
      "href",
      "/workspace?path=%2F.liaoran%2Fmemory%2Fprojects%2Ftest%2Fproject-test-netherlands-travel-plan.md",
    );
  });
});

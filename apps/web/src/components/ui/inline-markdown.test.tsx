import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InlineMarkdown } from "./inline-markdown";

describe("InlineMarkdown", () => {
  it.each(["1.", "1)"])(
    "keeps an empty ordered-list marker visible: %s",
    (content) => {
      const html = renderToStaticMarkup(<InlineMarkdown content={content} />);

      expect(html).toContain(content);
    },
  );

  it("keeps ordered-list-looking titles inline", () => {
    const html = renderToStaticMarkup(
      <InlineMarkdown content="1. Review the task" />,
    );

    expect(html).toContain("1. Review the task");
    expect(html).not.toContain("<ol");
    expect(html).not.toContain("<li");
  });
});

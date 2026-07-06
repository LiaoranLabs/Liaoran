import { describe, expect, it } from "vitest";

import { inlineDispositionFor } from "../src/lib/content-disposition";

// The escaping here is load-bearing for BOTH the workspace and sandbox
// file-bytes routes — a divergence or regression is a header-injection
// or wrong-filename bug.
describe("inlineDispositionFor", () => {
  it("passes ASCII names through both fields", () => {
    expect(inlineDispositionFor("report.pdf")).toBe(
      `inline; filename="report.pdf"; filename*=UTF-8''report.pdf`,
    );
  });

  it("underscores non-ASCII in the fallback and RFC5987-encodes filename*", () => {
    const d = inlineDispositionFor("报告.pdf");
    expect(d).toContain('filename="__.pdf"');
    expect(d).toContain("filename*=UTF-8''%E6%8A%A5%E5%91%8A.pdf");
  });

  it("neutralizes quotes, backslashes, and CR/LF (no header injection)", () => {
    const d = inlineDispositionFor('a"b\\c\r\nx.txt');
    expect(d).toContain('filename="a_b_c__x.txt"');
    // Raw CR/LF must never survive into the header value.
    expect(d).not.toMatch(/[\r\n]/);
  });
});

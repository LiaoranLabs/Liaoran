import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildToolDisplay } from "./tool-display.ts";
import { toolErr, toolOk, toolText } from "./tool-results.ts";

function display(
  toolName: string,
  data: unknown,
  args: Record<string, unknown> = {},
) {
  return buildToolDisplay({
    toolName,
    args,
    result: JSON.stringify(toolOk(data)),
    status: "done",
  });
}

describe("tool result normalization", () => {
  it("keeps research sources while excluding unsafe link targets", () => {
    const result = display("web_search", {
      kind: "web_search",
      query: "Liaoran",
      sources: [
        {
          title: "<strong>Docs</strong>",
          url: "https://example.com/docs",
          snippet: "<b>Official</b> docs",
        },
        {
          title: "Unsafe link",
          url: "javascript:alert(1)",
          snippet: "Text only",
        },
      ],
    });
    const details = result.details[0];
    assert.ok(details.kind === "items");
    assert.equal(details.items[0].label, "Docs");
    assert.equal(details.items[0].detail, "Official docs");
    assert.deepEqual(details.items[0].target, {
      kind: "url",
      value: "https://example.com/docs",
    });
    assert.equal(details.items[1].target, undefined);
    assert.equal(result.badge?.value, 2);
  });

  it("normalizes saved search text without changing the stored payload", () => {
    const text =
      '# web_search "Liaoran"\n\n1. Docs\nhttps://example.com\nOld snippet';
    const result = buildToolDisplay({
      toolName: "web_search",
      args: {},
      result: JSON.stringify(toolText(text)),
      status: "done",
    });
    assert.ok(result.details[0].kind === "items");
    assert.equal(
      result.details[0].items[0].target?.value,
      "https://example.com",
    );
    assert.equal(result.details[0].items[0].detail, "Old snippet");
    const fallback = display("web_search", {
      kind: "text",
      text: "An unrecognized saved search response",
    });
    assert.ok(fallback.details[0].kind === "text");
    assert.equal(
      fallback.details[0].text,
      "An unrecognized saved search response",
    );
  });

  it("retains source metadata and empty searches from the existing search contract", () => {
    const text =
      '# web_search "reference"\n\n1. First\nhttps://example.com/first\n_1 day ago_\nFirst paragraph\n\nMore detail\n\n2. Second\nhttps://example.com/second\nSecond snippet';
    const result = display("web_search", { kind: "text", text });
    assert.ok(result.details[0].kind === "items");
    assert.equal(result.details[0].items.length, 2);
    assert.equal(
      result.details[0].items[0].detail,
      "1 day ago · First paragraph\n\nMore detail",
    );
    const empty = display("web_search", {
      kind: "text",
      text: '# web_search "missing"\n\n(no matches)',
    });
    assert.ok(empty.details[0].kind === "items");
    assert.equal(empty.details[0].items.length, 0);
    assert.equal(empty.badge?.value, 0);
  });

  it("resolves SDK directory entries and grep hits to real file paths", () => {
    const list = display("list", {
      path: "/reports",
      entries: ["report.html (1.2 KB)", "archive/"],
    });
    assert.ok(list.details[0].kind === "items");
    assert.deepEqual(list.details[0].items[0].target, {
      kind: "file",
      value: "/reports/report.html",
    });
    assert.equal(list.details[0].items[1].target, undefined);
    const grep = display("grep", {
      matches: [
        "/reports/report.html:12: next steps",
        { file: "/notes.md", line: 2, context: " 1\tbefore\n>2\tmatch" },
      ],
    });
    assert.ok(grep.details[0].kind === "items");
    assert.deepEqual(grep.details[0].items[0].target, {
      kind: "file",
      value: "/reports/report.html",
    });
    assert.equal(grep.details[0].items[0].detail, "next steps");
    assert.equal(grep.details[0].items[1].detail, "1\tbefore\n>2\tmatch");
  });

  it("uses recorded file paths and keeps partial-read line numbers", () => {
    const read = display(
      "read",
      {
        path: "/saved.txt",
        content: "20\tvalue",
        totalLines: 80,
        fromLine: 20,
        toLine: 20,
      },
      { path: "saved.txt" },
    );
    assert.deepEqual(read.target, { kind: "file", value: "/saved.txt" });
    assert.ok(read.details[0].kind === "file");
    assert.equal(read.details[0].fromLine, 20);
    assert.equal(read.details[0].content, "20\tvalue");
    const write = display(
      "write",
      { path: "/saved.txt", lines: 1 },
      { path: "saved.txt", content: "value" },
    );
    assert.deepEqual(write.target, { kind: "file", value: "/saved.txt" });
    assert.equal(
      display("write", {}, { path: "relative.txt", content: "value" }).target,
      undefined,
    );
  });

  it("keeps command streams and distinguishes zero from a missing exit code", () => {
    for (const exitCode of [0, 2]) {
      const result = display(
        "bash",
        { stdout: "\u001b[32moutput\u001b[0m", stderr: "warning", exitCode },
        { command: "check" },
      );
      assert.equal(result.status, exitCode === 0 ? "done" : "error");
      assert.equal(result.badge?.value, exitCode);
      assert.ok(result.details[0].kind === "command");
      assert.equal(result.details[0].stdout, "output");
      assert.equal(result.details[0].stderr, "warning");
    }
    assert.equal(display("bash", { stdout: "output" }).badge, undefined);
  });

  it("does not turn a failed edit into a successful diff", () => {
    const args = { path: "/missing.txt", old_string: "old", new_string: "new" };
    const sdkFailure = display("edit", { error: "File not found" }, args);
    const envelopeFailure = buildToolDisplay({
      toolName: "edit",
      args,
      status: "done",
      result: JSON.stringify(toolErr("not_found", "File not found")),
    });
    for (const result of [sdkFailure, envelopeFailure]) {
      assert.equal(result.status, "error");
      assert.equal(result.error, "File not found");
      assert.deepEqual(result.details, []);
    }
  });

  it("keeps fetch content, saved artifacts, and preview URLs actionable", () => {
    const result = display(
      "fetch_url",
      {
        status: 200,
        finalUrl: "https://example.com/final",
        contentType: "text/plain",
        bytes: 12,
        body: "Page content",
        path: "/page.txt",
        truncated: true,
      },
      { url: "https://example.com" },
    );
    assert.deepEqual(
      result.details.map((detail) => detail.kind),
      ["items", "file", "text"],
    );
    assert.ok(result.details[0].kind === "items");
    assert.equal(
      result.details[0].items[0].target?.value,
      "https://example.com/final",
    );
    assert.equal(result.details[0].truncated, true);
    assert.ok(result.details[2].kind === "text");
    assert.equal(result.details[2].text, "Page content");
    const preview = buildToolDisplay({
      toolName: "expose_preview",
      args: { port: 3000 },
      status: "done",
      result: JSON.stringify(
        toolText(
          "Preview live: https://preview.example.com (container port 3000).",
        ),
      ),
    });
    assert.deepEqual(preview.target, {
      kind: "url",
      value: "https://preview.example.com/",
    });
  });

  it("uses the persisted task identity and content", () => {
    const result = display(
      "task_update",
      {
        kind: "task_update",
        task: { id: "saved-task", title: "Saved title", status: "next" },
        changes: [],
      },
      { taskId: "input-task", title: "Input title" },
    );
    assert.equal(result.summary, "Saved title");
    assert.deepEqual(result.target, { kind: "task", value: "saved-task" });
    assert.equal(result.badge?.value, 0);
    assert.ok(result.details[0].kind === "gtd");
  });

  it("keeps plan gates separate from provider output", () => {
    const result = buildToolDisplay({
      toolName: "execute_code",
      args: {},
      status: "done",
      result: "[plan-upgrade-required] feature=codeExecution\nUpgrade required",
    });
    assert.equal(result.planGate, "codeExecution");
    assert.equal(result.status, "error");
    assert.deepEqual(result.details, []);
  });
});

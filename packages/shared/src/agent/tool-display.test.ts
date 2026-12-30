import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RunCodeGroup } from "./run-view.ts";
import { buildToolDisplay, codeGroupDisplay } from "./tool-display.ts";
import { toolErr, toolOk, toolOutputFailed, toolText } from "./tool-results.ts";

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

function codeGroup(...scripts: string[]): RunCodeGroup {
  return {
    kind: "code-group",
    key: "0",
    parts: scripts.map((code, i) => ({
      kind: "tool",
      key: String(i),
      timestamp: "",
      toolName: "execute_code",
      status: "done",
      args: { code },
    })),
  };
}

describe("tool result normalization", () => {
  it("describes the first Composio action and keeps its result", () => {
    const toolName = "tool_6Abc829_COMPOSIO_MULTI_EXECUTE_TOOL";
    const email = {
      tool_slug: "GMAIL_SEND_EMAIL",
      arguments: {
        recipient_email: "ada@example.com",
        subject: "Design review\nSecond line",
        body: "Private message",
      },
    };
    const post = {
      tool_slug: "TWITTER_CREATION_OF_A_POST",
      arguments: { text: "Release notes" },
    };
    const result = display(toolName, { id: "message-1" }, {
      tools: [email, post],
    });
    assert.equal(result.title, "Composio · Send email +1");
    assert.equal(result.summary, "ada@example.com · Design review");
    const [detail] = result.details;
    assert.ok(detail.kind === "text");
    assert.deepEqual(JSON.parse(detail.text), { id: "message-1" });
    const live = buildToolDisplay(
      { toolName, args: { tools: [post] }, status: "running" },
      "zh-CN",
    );
    assert.equal(live.title, "Composio · 在 X 发帖");
    assert.equal(live.summary, "Release notes");
  });

  it("limits Composio search previews and masks credentials without relabeling other MCP calls", () => {
    const toolName = "tool_composio_COMPOSIO_SEARCH_TOOLS";
    const search = display(
      toolName,
      { content: [{ type: "text", text: "api_key=private-key" }] },
      { queries: [{ use_case: "Check email " + "a".repeat(100) }] },
    );
    assert.equal(search.title, "Composio · Find tools");
    assert.ok(search.summary.startsWith("Check email "));
    assert.equal(search.summary.length, 60);
    assert.doesNotMatch(JSON.stringify(search), /private-key/);
    const error = buildToolDisplay({
      toolName,
      status: "error",
      args: { url: "https://example.com?token=secret" },
      result: "ERROR: Invalid Bearer private-credential",
    });
    assert.equal(error.summary, "");
    assert.equal(error.error, "Invalid Bearer …");
    assert.equal(error.status, "error");
    const other = "tool_abc_SEARCH_TOOLS";
    assert.equal(display(other, {}).summary, other);
  });

  it("uses a code step's purpose during execution and keeps the original program and result", () => {
    const args = {
      title: "Check launch deadlines",
      code: "return await tools.tasks_list({})",
    };
    const input = {
      toolName: "execute_code",
      args,
      status: "running" as const,
    };
    const live = buildToolDisplay(input);
    const saved = display("execute_code", { exitCode: 0, value: 42 }, args);
    assert.equal(live.title, args.title);
    assert.equal(saved.title, live.title);
    assert.equal(saved.summary, "");
    assert.ok(
      saved.details.some(
        (item) => item.kind === "text" && item.text === args.code,
      ),
    );
    assert.ok(
      saved.details.some(
        (item) => item.kind === "text" && item.text.includes("42"),
      ),
    );
  });

  it("recognizes historical tool and file operations without using quoted code or URL credentials", () => {
    const args = {
      title: "Run code",
      code: [
        'const example = "tools.delete({})";',
        'const data = await tools["fetch_url"]({url:"https://user:password@example.org/report?token=secret"});',
        'await fs.writeFile("/workspace/report.csv", data);',
      ].join("\n"),
    };
    const input = { toolName: "execute_code", args, status: "done" as const };
    assert.equal(buildToolDisplay(input).title, "Collect web sources");
    assert.equal(buildToolDisplay(input).summary, "example.org");
    assert.equal(buildToolDisplay(input, "zh-CN").title, "收集网页资料");
    const fallback = display(
      "execute_code",
      {},
      { code: 'const token = "secret";\nreturn token.length;' },
    );
    assert.equal(fallback.title, "Run JavaScript");
    assert.equal(fallback.badge?.value, 2);
  });

  it("keeps adjacent code purposes in order and prefers a specific title", () => {
    const group = codeGroup(
      ...["tasks_list", "task_view", "task_update", "task_update"].map(
        (name) => `return tools.${name}({})`,
      ),
    );
    assert.equal(codeGroupDisplay(group, "zh-CN").title, "更新任务");
    const summary = codeGroupDisplay(group, "en");
    assert.equal(summary.title, "Update task");
    assert.deepEqual(
      summary.stages.map((stage) => stage.range),
      ["1", "2", "3–4"],
    );
    group.parts.at(-1)!.args.title = "Reschedule next week's launch";
    assert.equal(
      codeGroupDisplay(group, "en").title,
      "Reschedule next week's launch",
    );
    assert.equal(codeGroupDisplay(group, "en").stages.length, 4);
    group.parts[2].args.title = group.parts[3].args.title;
    assert.equal(codeGroupDisplay(group, "en").stages.at(-1)?.range, "3–4");
  });

  it("summarizes research, preparation and delivery across a series of scripts", () => {
    const read = "await fs.readFile('/tmp/.dec23data');";
    const fetchSource = "await tools.fetch_url({url:source});";
    const remove = "await fs.unlink(tmp);";
    const save = "await fs.writeFile('/tmp/.dec23data',data);";
    const group = codeGroup(
      read + fetchSource + remove,
      read + fetchSource + remove + save,
      read + fetchSource + remove + save,
      "await tools.fetch_url({url:'https://www.bea.gov/data?token=hidden'}); await fs.readFile(path);" +
        remove,
      "await tools.read({path:source}); await tools.write({path:'/tmp/.dec23draft'});",
      "await fs.readFile('/tmp/.dec23draft');",
      read + "await tools.write({path:'/tmp/.dec23part'});",
      "await fs.readFile(draft); await fs.writeFile(path,body); await tools.attach_to_task({path});",
    );
    group.parts[0].args.title =
      "Read file · .dec23data → Read webpage → Delete file";
    group.parts[1].args.title = "Write file · .dec23data";
    assert.deepEqual(codeGroupDisplay(group, "zh-CN"), {
      title: "收集资料并添加附件",
      stages: [
        { range: "1–4", title: "收集网页资料", subject: "www.bea.gov" },
        { range: "5–7", title: "整理数据", subject: "" },
        { range: "8", title: "附加文件", subject: "" },
      ],
    });
    const cleanup = codeGroup(read + remove).parts[0];
    assert.equal(buildToolDisplay(cleanup).title, "Clean up working files");
    group.parts.push(cleanup);
    assert.equal(
      codeGroupDisplay(group, "en").title,
      "Collect sources and attach a file",
    );
    assert.equal(codeGroupDisplay(group, "en").stages.at(-1)?.range, "9");
  });

  it("preserves distinct sources, user files and returned attachment names", () => {
    const group = codeGroup(
      'await tools.fetch_url({url:source}); await tools.fetch_url({url:"https://a.example.org/"});',
      'await tools.fetch_url({url:"https://b.example.org/"});',
      'await tools.attach_to_task({path:"/tmp/.draft"})',
    );
    group.parts[2].result = JSON.stringify(
      toolOk({
        value: {
          details: toolOk({
            attached: { title: "Market report", path: "/files/report.pdf" },
          }),
        },
      }),
    );
    const summary = codeGroupDisplay(group, "en");
    assert.deepEqual(
      summary.stages.map((s) => s.subject),
      ["a.example.org", "b.example.org", "Market report"],
    );
    assert.equal(
      summary.title,
      "Collect sources and attach a file · Market report",
    );
    const deletion = display(
      "execute_code",
      {},
      { code: 'await fs.unlink("/files/old.csv");' },
    );
    assert.equal(deletion.title, "Delete file");
    assert.equal(deletion.summary, "old.csv");
    assert.equal(
      display("execute_code", {}, { code: "await fs.unlink(path);" }).title,
      "Delete file",
    );
  });

  it("distinguishes a failed Chrome page from a completed browser script", () => {
    const url = "https://www.nyse.com/markets/hours-calendars";
    const code = `async () => { await browser.cdp({method:'Target.createTarget',params:{url:'${url}'}}); return browser.cdp({method:'Runtime.evaluate'}); }`;
    const input = { toolName: "browser", args: { code } };
    const live = buildToolDisplay({ ...input, status: "running" });
    assert.equal(live.kind, "web");
    assert.equal(live.title, "Open webpage");
    assert.equal(live.summary, "www.nyse.com/markets/hours-calendars");
    const value = {
      url: "chrome-error://chromewebdata/",
      title: "www.nyse.com",
      text: "This site can’t be reached\nThe connection was reset.\nERR_CONNECTION_RESET",
    };
    const output = {
      status: "completed",
      result: { result: { type: "object", value } },
    };
    assert.ok(toolOutputFailed("browser", output));
    const saved = buildToolDisplay(
      { ...input, status: "done", result: JSON.stringify(output) },
      "zh-CN",
    );
    assert.equal(saved.title, "打开网页");
    assert.equal(saved.summary, live.summary);
    assert.equal(saved.status, "error");
    assert.equal(saved.error, "连接已重置，网页未能加载。");
    assert.deepEqual(saved.target, { kind: "url", value: url });
    const [detail] = saved.details;
    assert.ok(detail.kind === "browser");
    assert.equal(detail.page?.label, live.summary);
    assert.equal(detail.text, "");
    assert.equal(detail.technical.code, code);
    assert.deepEqual(JSON.parse(detail.technical.result!), output);
  });

  it("uses the final page after navigation and ignores error codes in normal content", () => {
    const result = display(
      "browser",
      {
        status: "completed",
        result: {
          url: "https://docs.example.org/help?session=private#section",
          title: "Network errors",
          text: "How to fix ERR_CONNECTION_RESET",
        },
      },
      {
        code: 'browser.cdp({method:"Page.navigate",params:{url:"https://example.org"}})',
      },
    );
    assert.equal(result.status, "done");
    assert.equal(result.error, undefined);
    assert.equal(result.summary, "Network errors · docs.example.org");
    const [detail] = result.details;
    assert.ok(detail.kind === "browser");
    assert.equal(detail.text, "How to fix ERR_CONNECTION_RESET");
    assert.equal(detail.page?.detail, "docs.example.org/help");
    assert.equal(
      result.target?.value,
      "https://docs.example.org/help?session=private#section",
    );
  });

  it("keeps browser errors visible and excludes internal or credentialed links", () => {
    const result = display(
      "browser",
      { status: "completed", result: { errorText: "net::ERR_TIMED_OUT" } },
      {
        code: 'browser.cdp({method:"Page.navigate", params:{url:"https://user:secret@example.org/?token=secret"}})',
      },
    );
    assert.equal(result.summary, "example.org");
    assert.equal(result.target, undefined);
    assert.equal(result.error, "The page took too long to respond.");
    const internal = display("browser", {
      status: "completed",
      result: { url: "chrome-error://chromewebdata/" },
    });
    assert.equal(internal.target, undefined);
    assert.equal(internal.error, "Page failed to load");
    const failed = display("browser", {
      status: "error",
      error: "Browser session expired",
    });
    assert.equal(failed.status, "error");
    assert.equal(failed.error, "The browser could not complete this step.");
  });

  it("keeps the purpose and unwraps browser text without exposing script metadata", () => {
    const args = {
      title: "Check holiday hours",
      code: "return browser.cdp({method:'Runtime.evaluate'})",
    };
    const input = { toolName: "browser", args, status: "running" as const };
    assert.equal(buildToolDisplay(input).title, args.title);
    const value = {
      title: "Trading hours",
      url: "https://example.org/calendar",
      text: "Monday   9:30–16:00\nThursday   Closed",
    };
    const result = display(
      "browser",
      {
        status: "completed",
        executionId: "private-id",
        result: { result: { type: "object", value } },
      },
      args,
    );
    assert.equal(result.title, args.title);
    assert.equal(result.summary, "Trading hours · example.org");
    const [detail] = result.details;
    assert.ok(detail.kind === "browser");
    assert.equal(detail.text, "Monday 9:30–16:00\nThursday Closed");
    assert.equal(detail.page?.target?.value, value.url);
    const plain = display(
      "browser",
      {
        status: "completed",
        result: { result: { type: "string", value: "Closed on Thursday" } },
      },
      args,
    );
    assert.ok(plain.details[0].kind === "browser");
    assert.equal(plain.details[0].text, "Closed on Thursday");
  });

  it("returns readable links and tabs without browser internals", () => {
    const links = display("browser", {
      status: "completed",
      result: {
        url: "https://example.org",
        links: [
          { text: "Trading calendar", href: "/hours" },
          { text: "Credentials", href: "javascript:void(0)" },
        ],
      },
    });
    const [detail] = links.details;
    assert.ok(detail.kind === "browser");
    assert.equal(detail.items.length, 1);
    assert.equal(detail.items[0].label, "Trading calendar");
    assert.equal(detail.items[0].target?.value, "https://example.org/hours");
    const tabs = display(
      "browser",
      {
        status: "completed",
        result: {
          targetInfos: [
            {
              targetId: "tab",
              type: "page",
              title: "Markets",
              url: "https://example.org/markets",
            },
            {
              targetId: "frame",
              type: "iframe",
              title: "Frame",
              url: "https://example.org/frame",
            },
          ],
        },
      },
      { code: "browser.cdp({method:'Target.getTargets'})" },
    );
    assert.equal(tabs.title, "List browser tabs");
    assert.ok(tabs.details[0].kind === "browser");
    assert.deepEqual(
      tabs.details[0].items.map((item) => item.label),
      ["Markets"],
    );
  });

  it("normalizes browser actions without promoting input values or protocol IDs", () => {
    for (const [method, params, title] of [
      ["Runtime.evaluate", "expression:'element.click()'", "Click on the page"],
      [
        "Runtime.evaluate",
        "expression:'window.scrollBy(0, 500)'",
        "Scroll the page",
      ],
      ["Input.insertText", "text:'sensitive input'", "Fill in a field"],
    ]) {
      const code = `await browser.cdp({method:'Page.enable'}); return browser.cdp({method:'${method}',params:{${params}}})`;
      const result = display(
        "browser",
        {
          status: "completed",
          executionId: "internal",
          result: { frameId: "frame" },
        },
        { code },
      );
      assert.equal(result.title, title);
      assert.equal(result.summary, "");
      const [detail] = result.details;
      assert.ok(detail.kind === "browser");
      assert.equal(detail.note, "The browser returned no page content.");
      assert.equal(detail.technical.code, code);
    }
  });

  it("reserves browser image previews for embedded screenshots from the SDK", () => {
    const screenshot = {
      type: "browser_screenshot",
      mediaType: "image/png",
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    };
    const detail = display("browser", {
      status: "completed",
      result: screenshot,
    }).details[0];
    assert.ok(detail.kind === "browser");
    assert.equal(detail.screenshot, `data:image/png;base64,${screenshot.data}`);
    assert.equal(detail.text, "");
    const invalid = display("browser", {
      status: "completed",
      result: { ...screenshot, mediaType: "image/svg+xml" },
    }).details[0];
    assert.ok(invalid.kind === "browser");
    assert.equal(invalid.screenshot, undefined);
  });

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

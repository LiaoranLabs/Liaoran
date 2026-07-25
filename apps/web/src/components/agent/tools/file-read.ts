import { createElement } from "react";
import {
  formatFileReadText,
  parseFileReadResult,
  parseToolEnvelope,
} from "@liaoran/shared/agent/tool-results";
import { getResultText, type ToolRenderer } from "./types";

interface FileReadLine {
  lineNumber?: number;
  text: string;
}

interface FileReadViewProps {
  filePath: string;
  content?: string;
  offset?: number;
  limit?: number;
}

function parseFileReadLines(content: string): FileReadLine[] {
  if (!content) {
    return [];
  }

  const lines = content.split("\n");
  const numbered = lines.every((line) => /^\d+\t/.test(line));

  return lines.map((line, index) => {
    if (!numbered) {
      return { lineNumber: index + 1, text: line };
    }

    const [lineNumber, ...rest] = line.split("\t");
    return {
      lineNumber: Number(lineNumber),
      text: rest.join("\t"),
    };
  });
}

function renderLineText(text: string) {
  if (text.length === 0 || text === "␠ empty file") {
    return createElement(
      "span",
      { className: "italic text-muted-foreground/60" },
      text.length === 0 ? "␠ empty line" : text,
    );
  }

  return createElement("span", { className: "whitespace-pre-wrap break-all" }, text);
}

function renderRow(lineNumber: number | string, text: string, key: string) {
  return createElement(
    "tr",
    { key, className: "align-top" },
    createElement(
      "td",
      {
        className:
          "w-px select-none whitespace-nowrap pl-2 pr-2 py-px text-right align-top tabular-nums text-tool-muted",
      },
      lineNumber,
    ),
    createElement(
      "td",
      { className: "pr-3 py-px text-tool-foreground" },
      renderLineText(text),
    ),
  );
}

function FileReadView({ filePath, content, offset, limit }: FileReadViewProps) {
  const isWaitingForOutput = content === undefined;
  const isEmptyRange = content === "(requested range is empty)";
  const lines = parseFileReadLines(content ?? "");
  const rangeLabel = offset !== undefined || limit !== undefined
    ? `Showing ${lines.length} line${lines.length !== 1 ? "s" : ""}${offset !== undefined ? ` from ${offset}` : ""}`
    : `${lines.length} line${lines.length !== 1 ? "s" : ""} in file`;

  const header = createElement(
    "div",
    {
      className:
        "flex items-baseline gap-2 border-b border-tool-border px-3 py-1",
    },
    createElement(
      "span",
      { className: "min-w-0 flex-1 truncate font-mono text-xs text-tool-foreground" },
      filePath,
    ),
    createElement(
      "span",
      { className: "shrink-0 text-[11px] text-tool-muted" },
      isWaitingForOutput ? "…" : rangeLabel,
    ),
  );

  let body;
  if (isWaitingForOutput) {
    body = createElement(
      "div",
      { className: "px-3 py-3 font-mono text-xs text-muted-foreground" },
      "Tool result pending…",
    );
  } else if (isEmptyRange) {
    body = createElement(
      "div",
      { className: "px-3 py-3 font-mono text-xs text-muted-foreground" },
      "Requested line range is empty.",
    );
  } else {
    const rows = lines.length > 0
      ? lines.map((line, idx) => renderRow(line.lineNumber ?? "", line.text, `${idx}`))
      : [renderRow(1, "␠ empty file", "empty-file")];

    body = createElement(
      "div",
      { className: "overflow-x-auto" },
      createElement(
        "table",
        { className: "w-full min-w-[420px] border-separate border-spacing-0 font-mono text-xs leading-4" },
        createElement("tbody", null, rows),
      ),
    );
  }

  return createElement(
    "div",
    { className: "overflow-hidden rounded-md border border-tool-border bg-tool-surface text-xs" },
    header,
    body,
  );
}

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const path = typeof a.path === "string" ? a.path : "";
    return path ? `read ${path}` : "read file";
  },
  renderResult: (call, result) => {
    const path = call.args?.path;
    const offset = call.args?.offset;
    const limit = call.args?.limit;

    if (typeof path !== "string") {
      return null;
    }

    // The step log stores the read tool's output JSON-encoded
    // ({ path, content, totalLines, … }); unwrap it to the numbered
    // content the view renders. Now enveloped ({ ok, data }) — take
    // data when present. Error/media reads get the shared one-line
    // text; unparseable legacy results fall through raw.
    const raw = getResultText(result);
    const env = raw === null ? null : parseToolEnvelope(raw);
    if (env?.error) {
      return createElement(
        "p",
        { className: "text-sm leading-6 text-tool-foreground" },
        env.error.message,
      );
    }
    const source = env?.data ?? raw;
    const parsed = source == null ? null : parseFileReadResult(source);
    if (parsed && parsed.kind !== "text") {
      return createElement(
        "p",
        { className: "text-sm leading-6 text-tool-foreground" },
        formatFileReadText(parsed),
      );
    }

    return createElement(FileReadView, {
      filePath: parsed?.path ?? path,
      content:
        parsed?.content ??
        (typeof result?.result === "string" ? result.result : undefined),
      offset:
        parsed?.fromLine ?? (typeof offset === "number" ? offset : undefined),
      limit: typeof limit === "number" ? limit : undefined,
    });
  },
  foldByDefault: true,
};

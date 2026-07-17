import { createElement } from "react";
import { FileCode2 } from "lucide-react";
import {
  formatFileReadText,
  parseFileReadResult,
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
    { key, className: "align-top border-l-2 border-l-file-read-marker bg-file-read-subtle" },
    createElement(
      "td",
      {
        className:
          "w-11 select-none border-b border-border/60 bg-info-subtle px-2 py-0.5 text-right tabular-nums text-info-foreground",
      },
      lineNumber,
    ),
    createElement(
      "td",
      {
        className:
          "w-8 select-none border-b border-l border-border/60 bg-info-subtle px-2 py-0.5 text-center text-xs font-semibold text-info-foreground",
      },
      "›",
    ),
    createElement(
      "td",
      { className: "border-b border-l border-border/60 px-3 py-1 text-foreground" },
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
    { className: "flex items-start justify-between gap-3 border-b border-border bg-muted/40 px-3 py-2.5" },
    createElement(
      "div",
      { className: "flex min-w-0 items-start gap-2.5" },
      createElement(
        "div",
        { className: "mt-0.5 rounded-md border border-border bg-background p-1 text-muted-foreground" },
        createElement(FileCode2, { className: "h-3.5 w-3.5" }),
      ),
      createElement(
        "div",
        { className: "min-w-0" },
        createElement(
          "div",
          { className: "truncate font-mono text-xs text-foreground" },
          filePath,
        ),
        createElement(
          "div",
          { className: "mt-0.5 text-xs text-muted-foreground" },
          isWaitingForOutput ? "Waiting for file contents…" : rangeLabel,
        ),
      ),
    ),
    createElement(
      "span",
      {
        className:
          "inline-flex shrink-0 items-center rounded-full border border-info-border bg-info px-2 py-0.5 font-medium text-info-foreground",
      },
      "READ",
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
    { className: "overflow-hidden rounded-lg border border-border bg-background text-xs shadow-sm" },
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
    // content the view renders. Error/media reads get the shared
    // one-line text; unparseable legacy results fall through raw.
    const raw = getResultText(result);
    const parsed = raw === null ? null : parseFileReadResult(raw);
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

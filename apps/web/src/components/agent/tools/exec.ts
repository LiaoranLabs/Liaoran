import { createElement } from "react";
import {
  parseSandboxExecResult,
} from "@liaoran/shared/agent/tool-results";
import { ExecResultView } from "./exec-result-view";
import { getResultText, type ToolRenderer } from "./types";

export const exec: ToolRenderer = {
  preserveFormatting: true,
  formatCommand: (args) =>
    typeof args.command === "string" ? `$ ${args.command}` : "Run command",
  renderResult: (_call, result) => {
    const raw = getResultText(result);
    if (!raw) return null;
    const payload = parseSandboxExecResult(raw);
    if (payload) return createElement(ExecResultView, { payload });
    // Plan-gate block reasons and legacy strings render as plain text.
    return createElement(
      "p",
      { className: "whitespace-pre-wrap text-sm leading-6 text-tool-foreground" },
      raw,
    );
  },
};

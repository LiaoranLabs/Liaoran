import { createElement } from "react";
import {
  parseSandboxExecResult,
  parseToolEnvelope,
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
    // sandbox is enveloped ({ ok, data, error }) — unwrap; blocked runs
    // come back as a structured error.
    const env = parseToolEnvelope(raw);
    if (env?.error) {
      return createElement(
        "p",
        {
          className:
            "whitespace-pre-wrap text-sm leading-6 text-tool-foreground",
        },
        env.error.message,
      );
    }
    const payload = parseSandboxExecResult(env?.data ?? raw);
    if (payload) return createElement(ExecResultView, { payload });
    // Plan-gate block reasons and legacy strings render as plain text.
    return createElement(
      "p",
      { className: "whitespace-pre-wrap text-sm leading-6 text-tool-foreground" },
      raw,
    );
  },
};

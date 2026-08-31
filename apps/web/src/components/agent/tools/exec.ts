import { createElement } from "react";
import {
  parseSandboxExecResult,
  parseToolEnvelope,
} from "@liaoran/shared/agent/tool-results";
import { ExecResultView } from "./exec-result-view";
import { getResultText, type ToolRenderer } from "./types";

export const exec: ToolRenderer = {
  renderResult: (_call, result) => {
    const raw = getResultText(result);
    if (!raw) return null;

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

    return createElement(
      "p",
      {
        className: "whitespace-pre-wrap text-sm leading-6 text-tool-foreground",
      },
      raw,
    );
  },
};

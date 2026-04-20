import { createElement } from "react";
import { FileReadView } from "@/components/agent/diff-view";
import type { ToolRenderer } from "./types";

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

    return createElement(FileReadView, {
      filePath: path,
      content: typeof result?.result === "string" ? result.result : undefined,
      offset: typeof offset === "number" ? offset : undefined,
      limit: typeof limit === "number" ? limit : undefined,
    });
  },
  foldByDefault: true,
};

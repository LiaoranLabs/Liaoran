import { FileContentView } from "@/components/agent/diff-view";
import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const p = typeof a.path === "string" ? a.path : "";
    return p ? `write ${p}` : "write file";
  },
  renderResult: (call) => {
    const path = call.args?.path;
    const content = call.args?.content;
    if (typeof path === "string" && typeof content === "string") {
      return <FileContentView filePath={path} content={content} />;
    }
    return null;
  },
  foldByDefault: true,
};

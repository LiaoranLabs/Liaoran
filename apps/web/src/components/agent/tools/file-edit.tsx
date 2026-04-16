import { DiffView } from "@/components/agent/diff-view";
import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const p = typeof a.path === "string" ? a.path : "";
    return p ? `edit ${p}` : "edit file";
  },
  renderResult: (call) => {
    const { path, old_string, new_string } = call.args ?? {};
    if (typeof path === "string" && typeof old_string === "string" && typeof new_string === "string") {
      return <DiffView filePath={path} oldText={old_string} newText={new_string} />;
    }
    return null;
  },
};

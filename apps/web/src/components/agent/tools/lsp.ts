import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const action = typeof a.action === "string" ? a.action : "";
    return action ? `lsp ${action}` : "lsp";
  },
};

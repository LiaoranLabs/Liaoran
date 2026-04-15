import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const query = typeof a.query === "string" ? a.query : "";
    return query ? `search tools "${query}"` : "search tools";
  },
};

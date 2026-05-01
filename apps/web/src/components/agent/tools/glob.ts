import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  foldByDefault: true,
  formatCommand: (a) => {
    const pattern = typeof a.pattern === "string" ? a.pattern : "";
    return pattern ? `glob ${pattern}` : "glob";
  },
};

import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const name = typeof a.name === "string" ? a.name : "";
    return name ? `invoke skill ${name}` : "invoke skill";
  },
  foldByDefault: true,
};

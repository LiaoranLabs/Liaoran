import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const path = typeof a.path === "string" ? a.path : ".";
    return `ls ${path}`;
  },
};
